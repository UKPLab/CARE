/**
 * Shared display of live presence (who else works on a link right now), used by the
 * top-bar badge (PresenceBadge.vue) and the study cards (StudyPresenceIcon.vue).
 *
 * The server sends people as `{key, anonymous, name?, adjective?, role?}` (backend/webserver/sockets/presence.js);
 * an anonymous person has no name, only a role like "physicist".
 *
 * @author Andrii Nikitin
 */

/** Icon of each anonymous role (Bootstrap icons), shown instead of initials */
export const ROLE_ICONS = Object.freeze({
  physicist: "lightning-charge",
  chemist: "droplet-half",
  astronomer: "stars",
  botanist: "flower1",
  geologist: "gem",
  biologist: "bug",
  mathematician: "calculator",
  linguist: "translate",
  historian: "hourglass-split",
  archaeologist: "compass",
  geneticist: "diagram-3",
  neuroscientist: "lightbulb",
  oceanographer: "water",
  meteorologist: "cloud-sun",
  ecologist: "tree",
  statistician: "bar-chart-line",
  cartographer: "map",
  cryptographer: "key",
  epidemiologist: "virus",
  philosopher: "book",
  engineer: "gear",
  computerScientist: "cpu",
  economist: "graph-up-arrow",
  anthropologist: "globe-europe-africa",
  ornithologist: "feather",
  volcanologist: "fire",
  glaciologist: "snow2",
  seismologist: "activity",
  microbiologist: "eyedropper",
  archivist: "archive",
});

/**
 * Translated label of a person: the user name, or a pseudonym like "Curious physicist".
 * The adjective agrees with the grammatical gender the language gives the role
 * (common.presence.roles.<role>.gender: "m" or "f"; French puts the adjective after the noun).
 * @param {Object} person
 * @param {function(string, Object=): string} t vue-i18n $t
 * @returns {string}
 */
export function presenceLabel(person, t) {
  if (!person?.anonymous) return person?.name || "";
  const role = ROLE_ICONS[person.role] ? person.role : "scientist";
  const gender = t(`common.presence.roles.${role}.gender`) === "f" ? "f" : "m";
  const adjective = person.adjective ? t(`common.presence.adjectives.${person.adjective}.${gender}`) : "";
  const label = adjective
    ? t("common.presence.anonymousName", {adjective, role: t(`common.presence.roles.${role}.name`)})
    : t(`common.presence.roles.${role}.name`);
  // Capital first letter: the adjective may come first ("curious" → "Curious physicist")
  const text = label.charAt(0).toUpperCase() + label.slice(1);
  return person.number ? `${text} ${person.number}` : text;
}

/** Two letters for the avatar of a named person */
export function presenceInitials(name) {
  const parts = String(name || "?").trim().split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || "?").slice(0, 2);
  return letters.toUpperCase();
}

/** Stable avatar colour from the person's key: the same person has the same colour for everyone */
export function presenceHue(key) {
  let hash = 0;
  for (const char of String(key || "")) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 360;
}

/**
 * People for display, with label, avatar and colour: named people first, by name; then anonymous
 * people in the order the server sends them (who came first). Pseudonyms are random, so sorting them
 * by name would only put the same adjective at the top ("Bold …", "Bold …").
 * @param {Array<Object>} people as sent by the server
 * @param {function(string): string} t vue-i18n $t
 * @returns {Array<Object>}
 */
export function presencePeople(people, t) {
  return (Array.isArray(people) ? people : [])
    .map((person, order) => ({
      ...person,
      label: presenceLabel(person, t),
      icon: person.anonymous ? (ROLE_ICONS[person.role] || "person") : null,
      initials: person.anonymous ? "" : presenceInitials(person.name),
      hue: presenceHue(person.key),
      order,
    }))
    .sort((a, b) => Number(a.anonymous) - Number(b.anonymous)
      || (a.anonymous ? a.order - b.order : a.label.localeCompare(b.label)));
}
