/** Pages this tab already holds, with the time it got them. A full page load, such as signing out, forgets them all. */
export const held = new Map<string, number>();
/** A refresh drops every kept page, so the next hover fetches them again. */
export const forgetPages = () => held.clear();
