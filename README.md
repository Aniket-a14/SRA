# SRA: Smart Requirements Analyzer

Turn rough notes or an old specification into a clear, reviewed requirements document. Pick an
industry standard or your own company template, and keep the document matched to your code.

**[Open SRA](https://sra-xi.vercel.app)** · [Release notes](./CHANGELOG.md) · [Report a problem or ask for a feature](https://github.com/Aniket-a14/SRA/issues)

![SRA home page](./assets/overview.png)

## What SRA does

- **Writes the document for you.** Describe the system in plain words, or upload an existing
  file, and SRA drafts the whole document and checks it before you see it.
- **Fits the format you use.** IEEE 830, ISO/IEC/IEEE 29148, Volere, Agile PRD, or your
  organization's own template. For regulated work it writes linked document sets, such as the
  user requirements, functional requirements, design and a traceability matrix.
- **Keeps requirements numbered and traceable.** Every requirement has one ID, links to the
  document it came from, and can be traced to the files that implement it.
- **Works with your own AI key.** You choose the provider and model.
- **Fits into your tools.** Export to Word, PDF, Markdown, spreadsheets and ReqIF, use the
  command line tool below, or let your coding assistant read the specification through MCP.

## The command line tool

The `sra` tool links a source repository to a specification on SRA.

```bash
npm install -g sra-srs-cli      # needs Node.js 26 or newer
sra doctor                      # checks your setup
sra auth login                  # sign in to your SRA account
```

```bash
sra analyze requirements.md --format iso29148   # start from prose
sra check --suggest                              # which files implement each requirement
sra reverse --notes "Internal billing tool."     # start from code that already exists
```

Every command is described in [`cli/README.md`](./cli/README.md).

## What is in this repository

| Folder | What it holds |
|---|---|
| [`cli/`](./cli) | Source of the `sra` command line tool, published on npm as `sra-srs-cli`. |
| [`openapi/`](./openapi) | The OpenAPI description of the API. It covers part of the API and grows over time. |
| [`assets/`](./assets) | Images used in this documentation. |

The SRA service itself (the web app and the backend) is developed in a private repository and
is not published here.

## Help and feedback

Open an issue in this repository. For security problems, see [SECURITY.md](./SECURITY.md).

## License

MIT. See [LICENSE](./LICENSE). It applies to what is in this repository only.
