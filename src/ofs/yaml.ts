// The only module that touches the vendored YAML parser (vendor/yaml, see vendor/README.md).

// @ts-ignore The vendored ESM build of `yaml` ships without type declarations.
import { parseDocument as parseDocumentUntyped } from '../../vendor/yaml/browser/index.js'

type YamlDocument = { errors: { message: string }[]; toJS(): unknown }

const parseDocument = parseDocumentUntyped as (
  source: string,
  options: { version: '1.2'; uniqueKeys: boolean; merge: boolean }
) => YamlDocument

export type YamlResult = { ok: true; value: unknown } | { ok: false; message: string }

/**
 * Parses one YAML 1.2 document. Duplicate mapping keys are an error (OFS §3), and so is a stream
 * with more than one document.
 */
export function parseYaml(text: string): YamlResult {
  try {
    const document = parseDocument(text, { version: '1.2', uniqueKeys: true, merge: false })
    if (document.errors.length > 0) {
      // The parser appends a multi-line excerpt of the source; the first line says what and where.
      return { ok: false, message: firstLine(document.errors[0].message) }
    }
    return { ok: true, value: document.toJS() }
  } catch (error) {
    return { ok: false, message: firstLine(error instanceof Error ? error.message : String(error)) }
  }
}

function firstLine(message: string): string {
  return message.split('\n')[0].replace(/:$/, '')
}
