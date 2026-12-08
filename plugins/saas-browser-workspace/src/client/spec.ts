// GenUI supports inline Markdown; website values remain plain text in these views.
export const plain = (value: string): string => value.replace(/[\\`*_{}[\]<>#|]/gu, '\\$&')
