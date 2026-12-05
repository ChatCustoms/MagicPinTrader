// Title given to a pin added from "Add many pins" without a name. Such pins
// stay pending: moderation refuses to approve them until they are named.
export const UNNAMED_PIN_TITLE = 'Unnamed pin';

export function isUnnamedPin(title: string | null | undefined): boolean {
  return (title ?? '').trim().toLowerCase() === UNNAMED_PIN_TITLE.toLowerCase();
}
