import Link from "next/link"
import { ArrowRight, Check, KeyRound, Terminal, Unplug } from "lucide-react"
import { DocsCodeBlock } from "@/components/docs/docs-code-block"
import {
    CLI_GROUPS,
    CLI_WORKFLOWS,
    HOSTED_MCP_URL,
    INSTALL_COMMAND,
    KEY_SCOPES,
    MCP_HOSTED_CLAUDE_CODE,
    MCP_CODEX_LOCAL,
    MCP_CONFIRM,
    MCP_HOSTED_JSON,
    MCP_HOSTED_CODEX,
    MCP_LOCAL_SETUP,
    MCP_PROMPTS,
    MCP_TOOLS,
    NPM_URL,
    TROUBLESHOOTING,
} from "@/content/developers"

function Eyebrow({ children }: { children: React.ReactNode }) {
    return (
        <span className="inline-flex items-center gap-3 text-sm font-mono text-muted-foreground mb-4">
            <span className="w-8 h-px bg-foreground/30" />
            {children}
        </span>
    )
}

function Section({ id, eyebrow, title, intro, children }: {
    id: string
    eyebrow: string
    title: string
    intro?: string
    children: React.ReactNode
}) {
    return (
        <section id={id} className="scroll-mt-24 border-b border-foreground/10">
            <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12 py-16 md:py-20">
                <Eyebrow>{eyebrow}</Eyebrow>
                <h2 className="text-3xl md:text-5xl font-display tracking-tight leading-[1] mb-4">{title}</h2>
                {intro ? <p className="text-lg text-muted-foreground max-w-2xl leading-relaxed mb-10">{intro}</p> : <div className="mb-10" />}
                {children}
            </div>
        </section>
    )
}

export function DevelopersView() {
    return (
        <>
            <div className="border-b border-foreground/10 pt-28 md:pt-36">
                <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-12 pb-14">
                    <Eyebrow>Command line &amp; AI assistants</Eyebrow>
                    <h1 className="text-5xl md:text-7xl font-display tracking-tight leading-[0.95] mb-6">
                        Requirements in your terminal
                        <br />
                        and your coding assistant.
                    </h1>
                    <p className="text-lg text-muted-foreground max-w-2xl leading-relaxed mb-3">
                        SRA turns a brief or your existing code into a requirements document and keeps it linked to the code.
                        Use it from a terminal or a CI job, and let Claude Code, Cursor or Codex read the documents and see
                        which code a change touches.
                    </p>
                    <p className="text-base text-muted-foreground max-w-2xl leading-relaxed mb-8">
                        It is the same account and the same documents as the web app.{" "}
                        <Link href="/auth/signup" className="underline underline-offset-4 text-foreground">Create a free account</Link>{" "}
                        first if you do not have one.
                    </p>
                    <div className="max-w-xl">
                        <DocsCodeBlock title="Install and sign in" language="bash" code={`${INSTALL_COMMAND}\nsra auth login --browser\nsra auth status`} className="my-0" />
                        <p className="text-xs text-muted-foreground mt-2">
                            <span className="font-mono">sra auth login --browser</span> opens your browser: sign in the way you normally do,
                            with Google, GitHub or a password, and choose Approve. <span className="font-mono">sra auth status</span> shows the account you are signed in as. Then try <span className="font-mono">sra formats</span> to see the document types you can create.
                        </p>
                    </div>
                    <div className="flex flex-wrap gap-x-6 gap-y-3 mt-6 text-sm">
                        <a href="#cli" className="inline-flex items-center gap-2 underline underline-offset-4">
                            <Terminal className="h-4 w-4" /> Command line
                        </a>
                        <a href="#mcp" className="inline-flex items-center gap-2 underline underline-offset-4">
                            <Unplug className="h-4 w-4" /> AI assistants (MCP)
                        </a>
                        <a href="#keys" className="inline-flex items-center gap-2 underline underline-offset-4">
                            <KeyRound className="h-4 w-4" /> Keys and access
                        </a>
                        <Link href="/docs/cli" className="inline-flex items-center gap-2 underline underline-offset-4">
                            Full reference <ArrowRight className="h-4 w-4" />
                        </Link>
                    </div>
                    <p className="text-sm text-muted-foreground mt-6 max-w-xl">
                        Needs Node.js 26 or newer. Free to install from{" "}
                        <a href={NPM_URL} className="underline underline-offset-4" rel="noopener noreferrer" target="_blank">npm</a>.
                        Creating documents uses your own AI key (Settings, AI keys), as it does in the web app. Reading,
                        checking and exporting do not. <span className="font-mono">sra doctor</span> shows what is missing, and reports
                        an error until an AI key is added.
                    </p>
                </div>
            </div>

            <Section
                id="cli"
                eyebrow="Command line"
                title="Create, connect, check, hand over"
                intro="Every command takes --help, and the ones that print results take --json for scripts."
            >
                <div className="grid gap-px bg-foreground/10 border border-foreground/10 md:grid-cols-2">
                    {CLI_WORKFLOWS.map((flow) => (
                        <div key={flow.id} className="bg-background p-6 md:p-8 min-w-0">
                            <h3 className="text-xl font-display mb-2">{flow.title}</h3>
                            <p className="text-sm text-muted-foreground leading-relaxed mb-3">{flow.body}</p>
                            <DocsCodeBlock title={flow.label} language="bash" code={flow.code} className="my-0" />
                        </div>
                    ))}
                </div>

                <h3 className="text-xl font-display mt-14 mb-4">Everything it covers</h3>
                <dl className="grid gap-px bg-foreground/10 border border-foreground/10 sm:grid-cols-2 lg:grid-cols-3">
                    {CLI_GROUPS.map((group) => (
                        <div key={group.title} className="bg-background p-5">
                            <dt className="font-medium mb-1">{group.title}</dt>
                            <dd className="font-mono text-xs text-muted-foreground leading-relaxed">{group.commands}</dd>
                        </div>
                    ))}
                </dl>
                <p className="text-sm text-muted-foreground mt-4">
                    Each command is explained in the{" "}
                    <Link href="/docs/cli" className="underline underline-offset-4">command line chapter</Link>.
                </p>
            </Section>

            <Section
                id="mcp"
                eyebrow="AI assistants (MCP)"
                title="Let your assistant read the requirements"
                intro="SRA speaks the Model Context Protocol, so a coding assistant can ask for a document, check what a change affects, and record which file implements a requirement, without you pasting anything."
            >
                <div className="grid gap-10 lg:grid-cols-2">
                    <div className="min-w-0">
                        <h3 className="text-xl font-display mb-2">On your machine</h3>
                        <p className="text-sm text-muted-foreground leading-relaxed mb-3">
                            For an assistant on the same computer. <span className="font-mono">sra mcp-setup</span> adds an{" "}
                            <span className="font-mono">sra</span> entry to the config files for Claude Code, Cursor and Codex in the
                            current folder, and keeps your other servers. It writes no key; the assistant starts{" "}
                            <span className="font-mono">sra mcp</span> and uses your sign-in.
                        </p>
                        <DocsCodeBlock title="In your project folder" language="bash" code={MCP_LOCAL_SETUP} className="my-0" />
                        <p className="text-sm text-muted-foreground leading-relaxed mt-4 mb-3">
                            <span className="font-medium text-foreground">Codex</span> only reads the project file in a folder you have told it
                            to trust. To add SRA for every folder instead, run this once. Remove that entry with{" "}
                            <span className="font-mono">codex mcp remove sra</span>; the project file is removed by deleting its{" "}
                            <span className="font-mono">sra</span> entry. If sign-in is not picked up, add{" "}
                            <span className="font-mono">--env SRA_API_KEY=your_key</span> to the command.
                        </p>
                        <DocsCodeBlock title="Codex, once" language="bash" code={MCP_CODEX_LOCAL} className="my-0" />
                        <ol className="list-decimal pl-5 mt-4 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
                            <li>
                                Open the assistant in that folder and approve the new <span className="font-mono">sra</span> server when
                                it asks. In Claude Code, run <span className="font-mono">claude</span> there first.
                            </li>
                            <li>
                                Check it is connected: in Claude Code, <span className="font-mono">{MCP_CONFIRM}</span> shows{" "}
                                <span className="font-mono">sra</span> as connected.
                            </li>
                            <li>To remove it, delete the <span className="font-mono">sra</span> entry from the config file (Codex: see above).</li>
                        </ol>
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-xl font-display mb-2">Over the web</h3>
                        <p className="text-sm text-muted-foreground leading-relaxed mb-3">
                            For an assistant that runs somewhere else. Create a read-only API key under Settings, API keys, put it in{" "}
                            <span className="font-mono">SRA_API_KEY</span>, then connect to this address. Each request is independent, so
                            there is no session to keep alive.
                            <span className="block font-mono text-xs text-foreground mt-2 break-all">{HOSTED_MCP_URL}</span>
                        </p>
                        <DocsCodeBlock
                            tabs={[
                                { label: "Claude Code", language: "bash", code: MCP_HOSTED_CLAUDE_CODE },
                                { label: "Codex", language: "bash", code: MCP_HOSTED_CODEX },
                                { label: "Any client (JSON)", language: "json", code: MCP_HOSTED_JSON },
                            ]}
                            className="my-0"
                        />
                        <p className="text-xs text-muted-foreground mt-2">
                            Claude Code stores the key in its own config. Codex does not store it: it reads <span className="font-mono">SRA_API_KEY</span> from the shell you start it in. If a client does not expand{" "}
                            <span className="font-mono">{"${SRA_API_KEY}"}</span> inside JSON headers, paste the key directly. To disconnect,
                            run <span className="font-mono">claude mcp remove sra</span> or <span className="font-mono">codex mcp remove sra-hosted</span>, and revoke the key in Settings.
                        </p>
                    </div>
                </div>

                <h3 className="text-xl font-display mt-14 mb-4">What the assistant can do</h3>
                <div className="md:hidden divide-y divide-foreground/10 border border-foreground/10">
                    {MCP_TOOLS.map((tool) => (
                        <div key={tool.name} className="p-4 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-xs font-medium text-foreground break-all">{tool.name}</span>
                                <span className="font-mono text-[11px] px-1.5 py-0.5 border border-foreground/15 text-muted-foreground shrink-0">
                                    {tool.access}
                                </span>
                            </div>
                            <p className="text-sm text-muted-foreground leading-relaxed">{tool.does}</p>
                            {tool.note ? <p className="text-xs text-foreground/80">{tool.note}</p> : null}
                        </div>
                    ))}
                </div>
                <div className="hidden md:block border border-foreground/10 overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="border-b border-foreground/10 bg-muted/10 text-left">
                                <th className="p-3 font-medium">Tool</th>
                                <th className="p-3 font-medium">What it gives the assistant</th>
                                <th className="p-3 font-medium whitespace-nowrap">Key needed</th>
                            </tr>
                        </thead>
                        <tbody>
                            {MCP_TOOLS.map((tool) => (
                                <tr key={tool.name} className="border-b border-foreground/10 last:border-0 align-top">
                                    <td className="p-3 font-mono text-xs whitespace-nowrap">{tool.name}</td>
                                    <td className="p-3 text-muted-foreground">
                                        {tool.does}
                                        {tool.note ? <span className="block mt-1 text-foreground/80">{tool.note}</span> : null}
                                    </td>
                                    <td className="p-3 font-mono text-xs">{tool.access}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <p className="text-sm text-muted-foreground mt-4 max-w-2xl">
                    These tools cannot start an analysis, spend your AI quota, delete anything or change your account, and the
                    only thing they can write is a link between a requirement and a file. The limit is this list of tools, not the
                    key: the key is an ordinary API key, so use a read-only one unless the assistant needs to record links.
                </p>

                <h3 className="text-xl font-display mt-14 mb-2">Example requests</h3>
                <p className="text-sm text-muted-foreground mb-4">They need at least one document in your account.</p>
                <ul className="grid gap-3 md:grid-cols-2">
                    {MCP_PROMPTS.map((prompt) => (
                        <li key={prompt} className="flex gap-3 border border-foreground/10 p-4 text-sm">
                            <Check className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                            <span>{prompt}</span>
                        </li>
                    ))}
                </ul>
                <p className="text-sm text-muted-foreground mt-4">
                    Setup for each assistant is in the{" "}
                    <Link href="/docs/mcp" className="underline underline-offset-4">assistants chapter</Link>.
                </p>
            </Section>

            <Section
                id="keys"
                eyebrow="Keys and access"
                title="You choose what a key can do"
                intro="Signing in with sra auth login creates a key for that machine. Keys last 90 days unless you choose otherwise, and sra auth logout revokes the one it made."
            >
                <div className="grid gap-px bg-foreground/10 border border-foreground/10 md:grid-cols-3">
                    {KEY_SCOPES.map((row) => (
                        <div key={row.scope} className="bg-background p-6">
                            <div className="font-mono text-sm mb-2">{row.scope}</div>
                            <p className="text-sm text-muted-foreground leading-relaxed">{row.allows}</p>
                        </div>
                    ))}
                </div>
                <p className="text-sm text-muted-foreground mt-4 max-w-2xl">
                    Give an assistant or a CI job the smallest scope that does the job. A key made with{" "}
                    <span className="font-mono">sra auth login</span> has read and write; add{" "}
                    <span className="font-mono">--admin</span> only when you need it. Google and GitHub accounts sign in with{" "}
                    <span className="font-mono">sra auth login --browser</span>. On a machine with no browser, create a key under
                    Settings and use <span className="font-mono">sra auth login --with-token</span>.
                </p>
            </Section>

            <Section id="help" eyebrow="When something is off" title="Quick fixes">
                <dl className="divide-y divide-foreground/10 border border-foreground/10">
                    {TROUBLESHOOTING.map((item) => (
                        <div key={item.problem} className="grid gap-2 p-5 md:grid-cols-[18rem_1fr] md:gap-8">
                            <dt className="font-medium">{item.problem}</dt>
                            <dd className="text-sm text-muted-foreground leading-relaxed">{item.fix}</dd>
                        </div>
                    ))}
                </dl>
                <div className="flex flex-wrap gap-4 mt-10 text-sm">
                    <Link href="/docs/cli" className="inline-flex items-center gap-2 underline underline-offset-4">
                        Command line chapter <ArrowRight className="h-4 w-4" />
                    </Link>
                    <Link href="/docs/mcp" className="inline-flex items-center gap-2 underline underline-offset-4">
                        Assistants chapter <ArrowRight className="h-4 w-4" />
                    </Link>
                    <Link href="/docs/api" className="inline-flex items-center gap-2 underline underline-offset-4">
                        REST API <ArrowRight className="h-4 w-4" />
                    </Link>
                    <Link href="/changelog" className="inline-flex items-center gap-2 underline underline-offset-4">
                        What changed <ArrowRight className="h-4 w-4" />
                    </Link>
                </div>
            </Section>
        </>
    )
}
