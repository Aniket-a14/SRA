/**
 * Shell completion built from the registered commands, so it cannot drift from them.
 */
const visible = (command) => command.commands.map((c) => c.name());

export function completionScript(program, shell) {
    const top = visible(program);
    const groups = program.commands.filter((c) => c.commands.length).map((c) => [c.name(), visible(c)]);

    if (shell === 'bash') {
        return [
            '# sra bash completion: eval "$(sra completion bash)"',
            '_sra() {',
            '    local cur=${COMP_WORDS[COMP_CWORD]} words=""',
            '    if [ "$COMP_CWORD" -eq 1 ]; then',
            `        words="${top.join(' ')}"`,
            '    elif [ "$COMP_CWORD" -eq 2 ]; then',
            '        case ${COMP_WORDS[1]} in',
            ...groups.map(([name, subs]) => `            ${name}) words="${subs.join(' ')}" ;;`),
            '        esac',
            '    fi',
            '    COMPREPLY=($(compgen -W "$words" -- "$cur"))',
            '}',
            'complete -o default -F _sra sra',
            ''
        ].join('\n');
    }
    if (shell === 'zsh') {
        return [
            '# sra zsh completion: eval "$(sra completion zsh)"',
            '_sra() {',
            '    if (( CURRENT == 2 )); then',
            `        compadd -- ${top.join(' ')}`,
            '    elif (( CURRENT == 3 )); then',
            '        case ${words[2]} in',
            ...groups.map(([name, subs]) => `            ${name}) compadd -- ${subs.join(' ')} ;;`),
            '            *) _files ;;',
            '        esac',
            '    else',
            '        _files',
            '    fi',
            '}',
            'compdef _sra sra',
            ''
        ].join('\n');
    }
    if (shell === 'fish') {
        return [
            '# sra fish completion: sra completion fish > ~/.config/fish/completions/sra.fish',
            `complete -c sra -n __fish_use_subcommand -a "${top.join(' ')}"`,
            ...groups.map(([name, subs]) =>
                `complete -c sra -n "__fish_seen_subcommand_from ${name}; and not __fish_seen_subcommand_from ${subs.join(' ')}" -a "${subs.join(' ')}"`),
            ''
        ].join('\n');
    }
    throw new Error('Supported shells: bash, zsh, fish.');
}
