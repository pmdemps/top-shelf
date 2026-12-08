// How the Barback finds its way around each AI's chat website.
//
// These are best guesses at each site's page layout as of December 2026, and sites change them without
// warning. When one stops working, `node barback.mjs check <ai>` says which step failed. Fix it without
// touching this file by putting just the changed parts in barback/sites.json, for example:
//   { "grok": { "reply": "div.my-new-reply-class" } }
//
// Every selector can list several options separated by commas; the first one on the page wins.
//   newChat   address that opens a fresh chat
//   input     the box you type into
//   send      the send button (if none is found, the Barback presses Enter)
//   busy      something that only shows while the AI is still writing, such as a Stop button
//   reply     one of the AI's replies; the Barback reads the last one
//   signedOut something that only shows when you're signed out
export const SITES = {
  chatgpt: {
    name: "ChatGPT",
    // A temporary chat keeps these out of your ChatGPT history and memory.
    newChat: "https://chatgpt.com/?temporary-chat=true",
    login: "https://chatgpt.com/",
    input: '#prompt-textarea, div[contenteditable="true"][id="prompt-textarea"], textarea[name="prompt-textarea"]',
    send: '[data-testid="send-button"], button[aria-label="Send prompt"]',
    busy: '[data-testid="stop-button"], button[aria-label*="Stop"]',
    reply: '[data-message-author-role="assistant"]',
    signedOut: '[data-testid="login-button"], a[href*="auth/login"], button:has-text("Log in")',
  },
  gemini: {
    name: "Gemini",
    newChat: "https://gemini.google.com/app",
    login: "https://gemini.google.com/app",
    input: 'rich-textarea div[contenteditable="true"], div.ql-editor[contenteditable="true"], div[role="textbox"][contenteditable="true"]',
    send: 'button.send-button, button[aria-label*="Send"]',
    busy: 'button[aria-label*="Stop"], .stop-icon',
    reply: "model-response message-content, model-response .model-response-text, model-response",
    signedOut: 'a[href*="accounts.google.com/ServiceLogin"], a:has-text("Sign in")',
  },
  grok: {
    name: "Grok",
    newChat: "https://grok.com/",
    login: "https://grok.com/",
    input: 'textarea[aria-label*="Ask"], div[contenteditable="true"], textarea',
    send: 'button[type="submit"][aria-label*="Submit"], button[aria-label*="Send"], button[type="submit"]',
    busy: 'button[aria-label*="Stop"]',
    reply: 'div[id^="response-"] .response-content-markdown, .response-content-markdown, div.message-bubble',
    signedOut: 'a[href*="sign-in"], a:has-text("Sign in"), button:has-text("Sign in")',
  },
  muse: {
    name: "Muse",
    // Least tested of the four. If check fails, open the site, find the reply's element with your browser's
    // Inspect tool, and put its selector in sites.json.
    newChat: "https://muse.ai/",
    login: "https://muse.ai/",
    input: 'textarea, div[contenteditable="true"], div[role="textbox"]',
    send: 'button[aria-label*="Send"], button[type="submit"]',
    busy: 'button[aria-label*="Stop"]',
    reply: '[data-message-author-role="assistant"], [data-role="assistant"], [class*="assistant-message"], [class*="AssistantMessage"], [class*="response"]',
    signedOut: 'a:has-text("Log in"), button:has-text("Log in"), a:has-text("Sign in"), button:has-text("Sign in")',
  },
};
