# SRA: Smart Requirements Analyzer

SRA turns a short brief into a reviewed requirements document, in the format you choose
(IEEE 830, ISO/IEC/IEEE 29148, Volere, Agile PRD, and linked validation document sets), and
traces each requirement back to the code that implements it.

- **Use it:** [sra-xi.vercel.app](https://sra-xi.vercel.app)
- **Release notes:** [CHANGELOG.md](./CHANGELOG.md)
- **Report a problem or ask for a feature:** open an issue in this repository.

![SRA overview](./assets/overview.png)

## What is in this repository

| Folder | What it holds |
|---|---|
| [`cli/`](./cli) | Source of the `sra` command line tool (published on npm as `sra-srs-cli`). |
| [`openapi/`](./openapi) | The OpenAPI description of the public API. It covers part of the API and grows with it. |
| [`assets/`](./assets) | Images used in the documentation. |

The SRA service itself (the web app, the generation pipeline and the backend) is developed in a
private repository and is not published here.

## The command line tool

```bash
npm install -g sra-srs-cli
sra doctor
```

See [`cli/README.md`](./cli/README.md) for every command. You need an SRA account and a key for
an AI provider of your choice.

## License

MIT. See [LICENSE](./LICENSE). This applies to what is in this repository only.
