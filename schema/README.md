# MIOTI protocol schema

The exact format of everything that crosses between a game and MIOTI, as JSON Schema 2020-12:

| File | What it describes |
| --- | --- |
| [`v1/bridge.schema.json`](v1/bridge.schema.json) | Messages between a game frame (the SDK) and the Play Shell, over `postMessage` |
| [`v1/rooms.schema.json`](v1/rooms.schema.json) | Messages over the room service's WebSocket |
| [`v1/http.schema.json`](v1/http.schema.json) | Public HTTP APIs that need no MIOTI session |
| [`v1/game.schema.json`](v1/game.schema.json) | `mioti.json`, the game file at the root of a build: its stats and boards |
| [`v1/defs.schema.json`](v1/defs.schema.json) | Every shared limit and identifier, stated once |

Use the SDK if you can. Read this when you write your own client, port the SDK to another engine, or
need an exact limit.

## Reading it

- **Lengths are UTF-16 code units**, as JavaScript's `String.length` counts them, not code points. In
  other languages, count UTF-16 units. Validate with `unicode: false` in ajv.
- **`x-mioti-binary` with `maxBytes`** marks an `ArrayBuffer`, which `postMessage` copies by
  structured clone. JSON Schema has no binary type.
- **`x-mioti-maxUtf8Bytes`** limits a string's size once encoded as UTF-8.
- **`x-mioti-maxMessageBytes`** limits a whole room frame's size as sent.
- **`x-mioti-maxFileBytes`** limits a file's size in bytes, before it is parsed (`mioti.json`: 16 KiB).
- **`x-mioti-boardStatsDeclared`** on `mioti.json`: every `boards[].stat` is a key of `stats`.
- **`x-mioti-uniqueKeys`** on an array: no two items share a value of any of the listed keys (no two
  boards share an `id`, and no stat feeds two boards).
- `x-mioti-` keywords state rules JSON Schema can't. Validators that don't know them ignore them, so
  check them yourself; [`test/protocol.mjs`](test/protocol.mjs) shows how.
- **Fields not listed are ignored**, except where a schema sets `additionalProperties: false`.
- **`deprecated: true`** marks old field names the service still reads. Don't send them.
- The platform checks every message itself. Passing the schema doesn't mean a request succeeds: it
  can still fail for reasons of state, such as `version_conflict`, `full` or `rate_limited`.

## Versions

The folder is the protocol version that games send (`mioti: 1`). [`v1/version.json`](v1/version.json)
holds the schema revision, and [`v1/CHANGELOG.md`](v1/CHANGELOG.md) lists what each revision added.
A revision only ever adds. A change that would reject something protocol 1 accepts gets a new
protocol version, which the platform serves next to the old one.

## How it's kept true

[`v1/corpus/`](v1/corpus) holds example messages, and example `mioti.json` files in `game.json`,
each labelled with the outcome the platform gives it. A `mioti.json` labelled `invalid` is refused,
so the build runs with stats off; one with `rule` passes plain JSON Schema and fails only that
`x-mioti-` rule. CI checks that the schema agrees with every label, and that the SDK, its mock, the Play Shell,
the room service and the Play API all accept and reject exactly what the schema says.
