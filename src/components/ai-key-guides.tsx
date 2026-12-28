import { KeyGuideCode, type KeyGuide } from "@/components/key-guide-dialog";

export const OPENAI_COMPATIBLE_PROVIDER_LABEL =
  "OpenAI-compatible (OpenRouter, GroqCloud, Together, Ollama, …)";

export type AiKeyGuideId = "gemini" | "openrouter" | "groq";

export const AI_KEY_GUIDE_OPTIONS: readonly {
  id: AiKeyGuideId;
  label: string;
}[] = [
  { id: "gemini", label: "Google Gemini (AI Studio) key steps" },
  { id: "openrouter", label: "OpenRouter key steps" },
  { id: "groq", label: "GroqCloud key steps" },
];

export const AI_KEY_GUIDES: Record<AiKeyGuideId, KeyGuide> = {
  gemini: {
    kicker: "AI key help · Google Gemini",
    title: "Get a free Gemini key from Google AI Studio",
    intro: (
      <>
        Google AI Studio is the quickest path if you have a Google account. Creating a key is
        free; usage is subject to Google&apos;s free-tier limits. If AI Studio is unavailable in
        your country, try OpenRouter or GroqCloud instead.
      </>
    ),
    fields: [
      { label: "Provider", value: "Google Gemini" },
      { label: "Model", value: "gemini-flash-latest" },
      { label: "Base URL", value: "Not needed for Gemini" },
    ],
    steps: [
      <>
        Open Google AI Studio&apos;s API key page (link below) and sign in with your Google
        account.
      </>,
      <>
        Click <strong>Create API key</strong>. Choose or create a Google Cloud project if asked,
        then copy the key and keep it private.
      </>,
      <>
        In this form choose <strong>Google Gemini</strong>, keep{" "}
        <KeyGuideCode>gemini-flash-latest</KeyGuideCode> or pick another exact ID from{" "}
        <strong>List models</strong> after saving, paste the key into <strong>API key</strong>,
        and click <strong>Save</strong>.
      </>,
      <>
        Click <strong>Test primary</strong> to confirm the connection. If it fails, check the key
        and the model ID.
      </>,
    ],
    links: [
      {
        href: "https://aistudio.google.com/apikey",
        label: "Google AI Studio — create an API key",
      },
      {
        href: "https://ai.google.dev/gemini-api/docs/models",
        label: "Gemini API — model IDs",
      },
    ],
    note: (
      <>
        Calls go directly from this browser to Google. Every AI attempt is listed in{" "}
        <strong>External call activity</strong> on this Settings page.
      </>
    ),
  },
  openrouter: {
    kicker: "AI key help · OpenRouter",
    title: "Use OpenRouter with an OpenAI-compatible connection",
    intro: (
      <>
        OpenRouter offers one key for many models, including some free ones. NutriPlan has no
        dedicated OpenRouter adapter, so choose the <strong>OpenAI-compatible</strong> provider
        in this form.
      </>
    ),
    fields: [
      { label: "Provider", value: OPENAI_COMPATIBLE_PROVIDER_LABEL },
      { label: "Base URL", value: "https://openrouter.ai/api/v1" },
      {
        label: "Model",
        value: "Exact ID from OpenRouter's model list (free IDs end in :free)",
      },
    ],
    steps: [
      <>
        Create or sign in to an OpenRouter account, then open the <strong>Keys</strong> page
        (link below). Creating a key is free.
      </>,
      <>
        Click <strong>Create Key</strong>, give it a name such as &ldquo;NutriPlan&rdquo;, and copy
        the key.
      </>,
      <>
        In this form choose <strong>OpenAI-compatible</strong> as Provider, enter the Base URL
        above, and paste the key into <strong>API key</strong>.
      </>,
      <>
        Open the models page (link below) and copy an exact model ID. Free models end in{" "}
        <KeyGuideCode>:free</KeyGuideCode>. After saving, you can also click{" "}
        <strong>List models</strong> and pick a row.
      </>,
      <>
        Click <strong>Save</strong>, then <strong>Test primary</strong>. Pick a vision-capable
        model if you use label scans.
      </>,
    ],
    links: [
      { href: "https://openrouter.ai/keys", label: "OpenRouter — API keys" },
      { href: "https://openrouter.ai/models", label: "OpenRouter — models and IDs" },
      { href: "https://openrouter.ai/docs/quickstart", label: "OpenRouter — quickstart" },
    ],
    note: (
      <>
        Free models have limits set by OpenRouter. A key is bound to the Base URL host when
        saved, so if you change the Base URL to another host, paste the key again. Every AI
        attempt is listed in <strong>External call activity</strong> on this page.
      </>
    ),
  },
  groq: {
    kicker: "AI key help · GroqCloud",
    title: "Use GroqCloud with an OpenAI-compatible connection",
    intro: (
      <>
        GroqCloud (Groq — not xAI&apos;s Grok) has a free tier with rate limits. NutriPlan has no
        dedicated GroqCloud adapter, so choose the <strong>OpenAI-compatible</strong> provider in
        this form.
      </>
    ),
    fields: [
      { label: "Provider", value: OPENAI_COMPATIBLE_PROVIDER_LABEL },
      { label: "Base URL", value: "https://api.groq.com/openai/v1" },
      { label: "Model", value: "Exact ID from GroqCloud's models page" },
    ],
    steps: [
      <>
        Create or sign in to a GroqCloud account, then open the <strong>API Keys</strong> page
        (link below). Creating a key is free.
      </>,
      <>
        Click <strong>Create API Key</strong>, copy the key, and keep it private.
      </>,
      <>
        In this form choose <strong>OpenAI-compatible</strong> as Provider, enter the Base URL
        above, and paste the key into <strong>API key</strong>.
      </>,
      <>
        Copy an exact model ID from GroqCloud&apos;s models page (link below), or click{" "}
        <strong>List models</strong> after saving and pick a row. Choose a vision-capable model
        for label scans.
      </>,
      <>
        Click <strong>Save</strong>, then <strong>Test primary</strong>.
      </>,
    ],
    links: [
      { href: "https://console.groq.com/keys", label: "GroqCloud — API keys" },
      { href: "https://console.groq.com/docs/models", label: "GroqCloud — model IDs" },
      {
        href: "https://console.groq.com/docs/openai",
        label: "GroqCloud — OpenAI compatibility docs",
      },
    ],
    note: (
      <>
        Free-tier limits are set by GroqCloud. A key is bound to the Base URL host when saved,
        so if you change the Base URL to another host, paste the key again. Every AI attempt is
        listed in <strong>External call activity</strong> on this page.
      </>
    ),
  },
};
