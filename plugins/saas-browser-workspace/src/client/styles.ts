export const importedStyles = new Set<string>()
export function registerImportedStyle(css: string): void { importedStyles.add(css) }
