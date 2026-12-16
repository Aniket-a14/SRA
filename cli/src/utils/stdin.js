/** Everything piped in, without the trailing newline a shell adds. */
export async function readStdin(stream = process.stdin) {
    let text = '';
    for await (const chunk of stream) text += chunk;
    return text.replace(/\r?\n$/, '');
}
