import { assertGraphId, type GraphClient, type GraphList } from '../graph.js'
import { isRecord, type Json, rec, str } from '../internal/guards.js'

export type TemplateCategory = 'MARKETING' | 'UTILITY' | 'AUTHENTICATION'

export interface TemplateSummary {
  id: string | null
  name: string | null
  language: string | null
  status: string | null
  category: string | null
  qualityScore: string | null
  rejectedReason: string | null
  components: unknown[]
  raw: Json
}

export function toTemplateSummary(raw: Json): TemplateSummary {
  const reason = str(raw.rejected_reason)
  return {
    id: str(raw.id),
    name: str(raw.name),
    language: str(raw.language),
    status: str(raw.status),
    category: str(raw.category),
    qualityScore: str(rec(raw.quality_score).score),
    // Meta answers rejected_reason "NONE" for approved templates.
    rejectedReason: reason === null || reason.toUpperCase() === 'NONE' ? null : reason,
    components: Array.isArray(raw.components) ? raw.components : [],
    raw,
  }
}

const LIST_FIELDS = 'id,name,language,status,category,quality_score,rejected_reason,components'

/**
 * Lists every template of a WABA. Check `complete` before using the result to delete local
 * rows: a truncated list makes live templates look like orphans.
 */
export async function listTemplates(
  client: GraphClient,
  wabaId: string,
  options: { name?: string; maxPages?: number } = {},
): Promise<GraphList<TemplateSummary>> {
  const result = await client.list<Json>(`${assertGraphId(wabaId, 'wabaId')}/message_templates`, {
    query: { fields: LIST_FIELDS, limit: 200, name: options.name },
    maxPages: options.maxPages,
  })
  return { items: result.items.filter(isRecord).map(toTemplateSummary), complete: result.complete }
}

/** Looks a template up by exact name. The `name` filter of the Graph API matches by PREFIX. */
export async function findTemplates(
  client: GraphClient,
  wabaId: string,
  name: string,
): Promise<TemplateSummary[]> {
  const { items } = await listTemplates(client, wabaId, { name })
  return items.filter((template) => template.name === name)
}

/**
 * Whether local templates missing from Meta's list may be removed: only with a complete list,
 * and never when Meta answers zero while the local store still has rows.
 */
export function canPruneLocalTemplates(remote: GraphList<unknown>, localCount: number): boolean {
  if (!remote.complete) return false
  return !(remote.items.length === 0 && localCount > 0)
}

export const TEMPLATE_LIMITS = {
  headerText: 60,
  body: 1024,
  footer: 60,
  buttons: 10,
  buttonText: 40,
} as const

const NAME = /^[a-z0-9_]{1,512}$/
const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g

export type TemplateProblem =
  | 'invalid_name'
  | 'invalid_category'
  | 'empty_body'
  | 'body_too_long'
  | 'named_variable'
  | 'variables_not_sequential'
  | 'variable_at_edge'
  | 'header_too_long'
  | 'footer_too_long'
  | 'footer_with_variable'
  | 'too_many_buttons'
  | 'button_text_too_long'

/** Distinct `{{n}}` placeholders in order of first appearance. A repeated one counts once. */
export function templateVariables(textValue: string): string[] {
  const seen: string[] = []
  for (const match of textValue.matchAll(VARIABLE)) {
    const name = match[1] ?? ''
    if (!seen.includes(name)) seen.push(name)
  }
  return seen
}

export interface TemplateDraft {
  name: string
  category: string
  body: string
  headerText?: string | undefined
  footer?: string | undefined
  buttonTexts?: readonly string[] | undefined
}

/**
 * Checks a draft against the rules that most often get a template rejected. A review can take
 * up to 24 hours, so catching these before submitting saves a day.
 */
export function validateTemplateDraft(draft: TemplateDraft): TemplateProblem[] {
  const problems: TemplateProblem[] = []
  if (!NAME.test(draft.name)) problems.push('invalid_name')
  if (!['MARKETING', 'UTILITY', 'AUTHENTICATION'].includes(draft.category))
    problems.push('invalid_category')

  const body = draft.body.trim()
  if (body === '') problems.push('empty_body')
  if (draft.body.length > TEMPLATE_LIMITS.body) problems.push('body_too_long')
  const variables = templateVariables(draft.body)
  // A named one comes back as INVALID_FORMAT, unless the template is created with
  // `parameter_format: named`, which `createTemplate` does not send.
  if (variables.some((name) => !/^\d+$/.test(name))) problems.push('named_variable')
  else if (
    variables
      .map(Number)
      .sort((a, b) => a - b)
      .some((value, index) => value !== index + 1)
  ) {
    problems.push('variables_not_sequential')
  }
  if (/^\{\{[^{}]*\}\}/.test(body) || /\{\{[^{}]*\}\}$/.test(body))
    problems.push('variable_at_edge')

  if (draft.headerText !== undefined && draft.headerText.length > TEMPLATE_LIMITS.headerText) {
    problems.push('header_too_long')
  }
  if (draft.footer !== undefined) {
    if (draft.footer.length > TEMPLATE_LIMITS.footer) problems.push('footer_too_long')
    if (templateVariables(draft.footer).length > 0) problems.push('footer_with_variable')
  }
  const buttons = draft.buttonTexts ?? []
  if (buttons.length > TEMPLATE_LIMITS.buttons) problems.push('too_many_buttons')
  if (buttons.some((label) => label.length > TEMPLATE_LIMITS.buttonText))
    problems.push('button_text_too_long')
  return problems
}

export interface CreateTemplateInput {
  name: string
  /** Defaults to `pt_BR`. */
  language?: string | undefined
  category: TemplateCategory
  components: readonly Json[]
}

/**
 * Adds the sample values Meta requires for every component with variables. A BODY with
 * `{{1}}` and no `example` is refused.
 */
export function withBodyExamples(
  components: readonly Json[],
  samples: readonly string[] = [],
): Json[] {
  return components.map((component) => {
    if (str(component.type)?.toUpperCase() !== 'BODY' || isRecord(component.example))
      return component
    const count = templateVariables(str(component.text) ?? '').length
    if (count === 0) return component
    const values = Array.from(
      { length: count },
      (_, index) => samples[index] ?? `sample ${index + 1}`,
    )
    return { ...component, example: { body_text: [values] } }
  })
}

export async function createTemplate(
  client: GraphClient,
  wabaId: string,
  input: CreateTemplateInput,
): Promise<{ id: string | null; status: string | null; category: string | null }> {
  const response = await client.post(`${assertGraphId(wabaId, 'wabaId')}/message_templates`, {
    body: {
      name: input.name,
      language: input.language ?? 'pt_BR',
      category: input.category,
      components: withBodyExamples(input.components),
    },
  })
  return { id: str(response.id), status: str(response.status), category: str(response.category) }
}

/**
 * Deletes a template. With only `name` Meta deletes EVERY language of that name; pass the
 * template id too to delete a single one. If Meta refuses, keep the local row.
 */
export async function deleteTemplate(
  client: GraphClient,
  wabaId: string,
  input: { name: string; templateId?: string | undefined },
): Promise<void> {
  await client.delete(`${assertGraphId(wabaId, 'wabaId')}/message_templates`, {
    query: { name: input.name, hsm_id: input.templateId },
  })
}

export async function getTemplate(
  client: GraphClient,
  templateId: string,
): Promise<TemplateSummary> {
  const raw = await client.get(assertGraphId(templateId, 'templateId'), {
    query: { fields: LIST_FIELDS },
  })
  return toTemplateSummary(raw)
}

/** Sample file limits for template headers, in bytes. */
export const HEADER_EXAMPLE_LIMITS: Record<string, number> = {
  'image/jpeg': 5 * 1024 * 1024,
  'image/png': 5 * 1024 * 1024,
  'video/mp4': 16 * 1024 * 1024,
  'application/pdf': 16 * 1024 * 1024,
}

export interface HeaderExampleInput {
  appId: string
  data: Uint8Array | ArrayBuffer
  mimeType: string
  filename: string
}

/**
 * Uploads the sample file of a media header and returns the handle for
 * `example.header_handle`, which does not accept a link. Uses the resumable upload API of the
 * app, with the token of the connection.
 */
export async function uploadHeaderExample(
  client: GraphClient,
  input: HeaderExampleInput,
): Promise<string> {
  const limit = HEADER_EXAMPLE_LIMITS[input.mimeType]
  const bytes = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data)
  if (limit === undefined) throw new TypeError('uploadHeaderExample: unsupported file type')
  if (bytes.byteLength > limit)
    throw new TypeError('uploadHeaderExample: file above the size limit')

  const session = await client.post(`${assertGraphId(input.appId, 'appId')}/uploads`, {
    query: { file_name: input.filename, file_length: bytes.byteLength, file_type: input.mimeType },
  })
  const sessionId = str(session.id)
  if (sessionId === null || !/^upload:[A-Za-z0-9_\-=?&.:%]+$/.test(sessionId)) {
    throw new TypeError('uploadHeaderExample: Meta answered without an upload session')
  }
  // The session id goes RAW in the path: it carries "?sig=..." and encoding the "?" breaks it.
  // This second call wants "Authorization: OAuth <token>" and a file_offset header.
  const uploaded = await client.post(sessionId, {
    rawBody: bytes as BodyInit,
    headers: { file_offset: '0', 'Content-Type': 'application/octet-stream' },
    authScheme: 'OAuth',
  })
  const handle = str(uploaded.h)
  if (handle === null) throw new TypeError('uploadHeaderExample: Meta answered without a handle')
  return handle
}
