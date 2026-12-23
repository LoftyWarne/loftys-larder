const CLAUDE_ID = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/;

// "claude-opus-5-5" as "Claude Opus 5.5". Worked out from the id rather than
// listed, so a new version needs no edit here. Any other id shows as it is.
export function modelDisplayName(id: string): string {
  const match = CLAUDE_ID.exec(id);
  const family = match?.[1];
  const major = match?.[2];
  if (family === undefined || major === undefined) return id;
  const minor = match?.[3];
  const version = minor === undefined ? major : `${major}.${minor}`;
  return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)} ${version}`;
}
