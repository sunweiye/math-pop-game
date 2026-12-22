# Maintaining the offline language registry

A fresh checkout already has `src/i18n/registry.json`. Normal development, builds, the service worker and the game do not fetch language data. Use this tool only to review a registry update.

## Choose a source

Run from the repository root. The first command shows help without network access or file writes. The next two commands are alternatives.

```sh
npm run i18n:registry -- --help
npm run i18n:registry -- --remote
npm run i18n:registry -- ./language-subtag-registry.txt
```

No arguments and `-h` also show help. For a local update, save the [complete IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) as the text file above. Prefix a filename starting with a dash with `./`.

Remote mode downloads that fixed HTTPS URL, refuses redirects and uses a 10-second deadline covering the request and response body. There is no custom URL option. Argument, file read, HTTP, network, timeout and parsing failures exit nonzero before replacing the output. A successful command writes `src/i18n/registry.json` relative to the working directory. Inspect the diff, run `npm run check` and `npm test`, and review any data changes before committing.

## Raw file format

See [RFC 5646, section 3.1.1](https://www.rfc-editor.org/rfc/rfc5646.html#section-3.1.1) and the [field definitions](https://www.rfc-editor.org/rfc/rfc5646.html#section-3.1.2). The file is UTF-8 text. Its first record is `File-Date: YYYY-MM-DD`. A line containing only `%%` separates records. Both LF and CRLF work.

```text
File-Date: 2026-11-18
%%
Type: language
Subtag: en
Description: English
Added: 2005-10-16
```

- Languages, scripts, regions, variants and extlangs use `Subtag`. Extlangs also need `Prefix`.
- Grandfathered and redundant records use `Tag`. A grandfathered tag may provide `Preferred-Value`.
- Some fields repeat or wrap. The importer ignores descriptions and their continuations and uses the last prefix when repeated.

The [illustrative fragment](examples/language-subtag-registry.example.txt) contains several record types. **Never use this fragment to replace the application snapshot.** The importer checks basic structure, required identifiers and nonempty usable data. It cannot certify completeness or every RFC constraint.

## Reproducibility

The output contains `fileDate`, the fixed `source`, `sha256`, `subtags`, `extlangs` and `grandfathered`. Lookup keys and subtag lists are lowercase. Grandfathered replacements retain their casing, falling back to the original tag. Record order is preserved. The JSON uses two-space indentation and a final newline.

The digest covers the original bytes before newline normalization. Two files with different line endings can yield identical lookup data with different digests. The generated JSON is not valid raw input.

To experiment without touching the application snapshot, use a temporary working directory.

```sh
registry_work=$(mktemp -d)
mkdir -p "$registry_work/src/i18n"
cp scripts/update-language-registry.mjs "$registry_work/"
(cd "$registry_work" && node update-language-registry.mjs --remote)
```

Inspect `$registry_work/src/i18n/registry.json`. The CLI tests use controlled responses and require no live IANA connection.
