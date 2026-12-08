// Input validation for the contact form. No dependencies.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * @param {unknown} body parsed JSON
 * @returns {{ ok: true, value: {name: string, email: string, message: string} } | { ok: false, errors: Record<string,string> }}
 */
export function validateContact(body) {
  const errors = {};
  const obj = body && typeof body === "object" && !Array.isArray(body) ? body : {};

  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const email = typeof obj.email === "string" ? obj.email.trim() : "";
  const message = typeof obj.message === "string" ? obj.message.trim() : "";

  if (name.length < 1 || name.length > 100) errors.name = "Name is required (1-100 characters).";
  if (email.length > 254 || !EMAIL_RE.test(email)) errors.email = "A valid email address is required.";
  if (message.length < 10 || message.length > 2000) errors.message = "Message must be 10-2000 characters.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, email, message } };
}
