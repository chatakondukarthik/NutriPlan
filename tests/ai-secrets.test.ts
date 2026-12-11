// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  boundHostFor,
  getKey,
  getKeyForHost,
  hasKey,
  readSecrets,
  setKey,
} from "@/lib/ai/secrets";

/**
 * Key handling is the highest-value target in a local-first app: a stored key
 * is real money and a real credential. Keys live in this browser and are sent
 * straight to the provider, so the host binding is the control that stops a
 * changed `baseUrl` from exfiltrating them.
 */

afterEach(() => {
  localStorage.clear();
});

describe("browser-held keys", () => {
  it("round-trips a fixed-endpoint key", () => {
    setKey("openai", "sk-a");
    expect(getKey("openai")).toBe("sk-a");
    expect(hasKey("openai")).toBe(true);
    expect(boundHostFor("openai")).toBeNull();
  });

  it("releases a host-bound key only for the host it was entered for", () => {
    setKey("openai", "sk-a", "API.Example.com");
    expect(getKeyForHost("openai", "api.example.com")).toBe("sk-a");
    expect(getKeyForHost("openai", "evil.example")).toBeNull();
    // A key entered for a custom host is not released to the provider's own
    // fixed endpoint: that would be the same host change, in reverse.
    expect(getKey("openai")).toBeNull();
    expect(boundHostFor("openai")).toBe("api.example.com");
  });

  it("keeps a separate binding per host so roles do not clobber each other", () => {
    setKey("openai", "primary-key", "api.primary.test");
    setKey("openai", "image-key", "api.image.test");
    expect(getKeyForHost("openai", "api.primary.test")).toBe("primary-key");
    expect(getKeyForHost("openai", "api.image.test")).toBe("image-key");
    // Saving the second host must not drop the first.
    setKey("openai", "image-key-2", "api.image.test");
    expect(getKeyForHost("openai", "api.primary.test")).toBe("primary-key");
    expect(getKeyForHost("openai", "api.image.test")).toBe("image-key-2");
    expect(Object.keys(readSecrets())).toHaveLength(2);
  });

  it("refuses an unbound key for a caller-supplied host", () => {
    setKey("openai", "sk-a");
    expect(getKeyForHost("openai", "api.example.com")).toBeNull();
    expect(getKey("openai")).toBe("sk-a");
  });

  it("clears every binding on removal", () => {
    setKey("openai", "sk-a", "api.example.com");
    setKey("openai", "sk-b", "api.other.test");
    setKey("openai", null);
    expect(getKey("openai")).toBeNull();
    expect(getKeyForHost("openai", "api.example.com")).toBeNull();
    expect(getKeyForHost("openai", "api.other.test")).toBeNull();
    expect(boundHostFor("openai")).toBeNull();
    expect(hasKey("openai")).toBe(false);
    expect(readSecrets()).toEqual({});
  });

  it("does not let removing one provider drop another", () => {
    setKey("openai", "sk-a", "api.example.com");
    setKey("anthropic", "sk-b");
    setKey("openai", null);
    expect(getKey("anthropic")).toBe("sk-b");
    expect(getKeyForHost("openai", "api.example.com")).toBeNull();
  });

  it("reads the legacy flat shape but treats it as unbound", () => {
    localStorage.setItem("nutriplan.aiSecrets", JSON.stringify({ openai: "sk-legacy" }));
    expect(getKey("openai")).toBe("sk-legacy");
    expect(getKeyForHost("openai", "api.example.com")).toBeNull();
  });

  it("reads the legacy host-binding shape only for the stored host", () => {
    localStorage.setItem(
      "nutriplan.aiSecrets",
      JSON.stringify({ keys: { openai: "sk-legacy" }, hosts: { openai: "api.example.com" } }),
    );
    expect(getKey("openai")).toBeNull();
    expect(getKeyForHost("openai", "API.Example.com")).toBe("sk-legacy");
    expect(getKeyForHost("openai", "evil.example")).toBeNull();
  });

  it("ignores malformed storage instead of throwing", () => {
    localStorage.setItem("nutriplan.aiSecrets", "{not-json");
    expect(getKey("openai")).toBeNull();
    expect(hasKey("openai")).toBe(false);
    setKey("openai", "sk-a");
    expect(getKey("openai")).toBe("sk-a");
  });
});
