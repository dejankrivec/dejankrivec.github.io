export const AI_MODELS = {
  openai: [
    { id: 'openai/gpt-4.1-mini', label: 'GPT-4.1 mini' },
    { id: 'openai/gpt-4.1', label: 'GPT-4.1' }
  ],
  groq: [
    { id: 'groq/openai/gpt-oss-120b', label: 'GPT-OSS 120B' },
    { id: 'groq/openai/gpt-oss-20b', label: 'GPT-OSS 20B' }
  ]
} as const
export type AiProviderName = keyof typeof AI_MODELS
export const providerForModel = (model: string): AiProviderName | null => {
  for (const provider of Object.keys(AI_MODELS) as AiProviderName[]) {
    if (AI_MODELS[provider].some(item => item.id === model)) return provider
  }
  return null
}
export const providerLabel = (provider: AiProviderName) => provider === 'groq' ? 'Groq' : 'OpenAI'
