// The platform stores a provider key as its first four characters, some asterisks, and its last
// four. `sra doctor` and `sra providers` show less than that: the last four only. A key's first
// characters name the provider and the key family, and the output is pasted into issues and logs.
export function lastFourOnly(maskedKey) {
    const text = String(maskedKey ?? '');
    if (text.length <= 8) return '****';
    return `****${text.slice(-4)}`;
}
