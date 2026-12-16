# Contributing to SRA

Thank you for your interest. This repository holds the source of the `sra` command line tool, the
OpenAPI description and the release notes. It mirrors our private monorepo, so changes are made
there. That shapes how you can help:

## Ways to help

- **Report a bug.** [Open an issue](https://github.com/sra-labs/SRA/issues/new/choose) with the
  version from `sra --version`, the steps to reproduce and the output (add `--verbose`). Remove
  keys and private document text first.
- **Ask a question or share an idea.** Use [Discussions](https://github.com/sra-labs/SRA/discussions).
- **Suggest a fix.** Describe it in an issue, with the file and the change you have in mind. We
  work it into the next release and credit you in the release notes if you like.
- **Improve the docs.** Point out anything unclear in a README or the OpenAPI file by opening an
  issue.

Pull requests are not merged here, because the code is built from the private monorepo. We will
not leave one unanswered: we will say so and carry the change over if it fits.

## Running the CLI from source

```bash
cd cli
npm install
node bin/sra.js doctor
```

You need Node.js 26 or newer and an SRA account. The CLI talks to the live service, so most
commands need `sra auth login` first.

## Security

Do not open a public issue for a vulnerability. Follow [SECURITY.md](./SECURITY.md).

## Conduct

Everyone taking part is expected to follow the [Code of Conduct](./CODE_OF_CONDUCT.md).
