/**
 * The published JSON Schema for the glade file, kept in step with the zod schema.
 *
 * `packages/schema/glade.schema.json` is for readers that are not this codebase: another
 * tool, a script in another language, or a language model asked to write a glade. It is
 * generated from `gladeFile` rather than written by hand, and this test fails when the
 * two drift apart. To regenerate after changing the format:
 *
 *   pnpm --filter web exec vitest run interchange.schema -u
 */

import { GLADE_VERSION, gladeFile, gladeJson, gladeMetaValue, gladeRichNode } from '@meadow/schema'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

// The recursive types become named definitions, so the schema reads as the format does.
const names = z.registry<{ id: string }>()
names.add(gladeRichNode, { id: 'GladeRichNode' })
names.add(gladeJson, { id: 'GladeJson' })
names.add(gladeMetaValue, { id: 'GladeMetaValue' })

function generate(): string {
  // Draft 7, and the input side of the schema: a field with a default may be left out
  // of a file, so it is not listed as required.
  const {
    $schema: _draft,
    definitions,
    ...root
  } = z.toJSONSchema(gladeFile, {
    target: 'draft-7',
    io: 'input',
    metadata: names,
    // Recursive rich text and meta need references; inlining them would never end.
    cycles: 'ref',
    // An import drops keys it does not know, and the input side of a zod schema says so
    // by leaving objects open. The published schema has always closed them: a writer
    // outside Meadow should hear about a misspelt field rather than lose it silently.
    override: ({ jsonSchema }) => {
      if (jsonSchema.type === 'object' && jsonSchema.properties) {
        jsonSchema.additionalProperties ??= false
      }
    },
  })
  const schema = {
    $ref: '#/definitions/GladeFile',
    definitions: { GladeFile: root, ...(definitions as Record<string, unknown>) },
  }
  const document = {
    title: `Meadow glade, format version ${GLADE_VERSION}`,
    description:
      'One Meadow board (a glade) as JSON: every object with its fields and rich text, arrow bindings, z-order and board metadata. Exporting, importing and exporting again produces the same file.',
    ...schema,
  }
  return `${JSON.stringify(document, null, 2)}\n`
}

describe('glade.schema.json', () => {
  it('matches the zod schema it is generated from', async () => {
    await expect(generate()).toMatchFileSnapshot('../../../../packages/schema/glade.schema.json')
  })
})
