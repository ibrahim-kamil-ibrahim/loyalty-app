// Merge API translation overrides over bundled JSON messages.
// 
// The database stores flat keys like "admin.translations.pageTitle", "common.save",
// "owner.login", "legal.terms" (from the import script's flatten function).
// The bundled JSON has nested structure: messages.admin.translations.pageTitle,
// messages.common.save, messages.owner.login, messages.legal.terms.
//
// This function:
//   1. Splits each API key on "." to determine the nested path
//   2. Walks the bundled JSON structure using those path parts
//   3. Sets the value ONLY where the path already exists in the bundled JSON
//   4. Ignores keys whose path doesn't exist (no new keys created)
//   5. Handles all webs (admin, common, owner, legal) without special-casing
//
// Returns a new merged messages object; the original bundled JSON is not modified.
function mergeOverrides(bundled, apiData) {
  // Deep clone the bundled JSON so we don't mutate the original
  const result = JSON.parse(JSON.stringify(bundled));

  for (const entry of apiData) {
    const { key, value } = entry;
    const parts = key.split('.');

    // Determine the top-level namespace from the first part
    const namespace = parts[0]; // e.g. "admin", "common", "owner", "legal"

    // Must have at least 2 parts (namespace + first key segment)
    if (parts.length < 2) continue;

    // Check if this namespace exists in the result object
    if (!(namespace in result)) continue;

    // Navigate to the parent of the target path
    let parent = result[namespace];
    for (let i = 1; i < parts.length - 1; i++) {
      if (!(parts[i] in parent)) {
        // Path doesn't exist in bundled JSON — skip this key
        parent = null;
        break;
      }
      parent = parent[parts[i]];
    }

    if (!parent) continue; // path didn't exist, skip

    // The last part is the key within the parent object
    const lastKey = parts[parts.length - 1];

    // Only set the value if the key already exists in the bundled JSON
    if (lastKey in parent) {
      parent[lastKey] = value;
    }
  }

  return result;
}

// Export for use by tests and the request config
module.exports = { mergeOverrides };