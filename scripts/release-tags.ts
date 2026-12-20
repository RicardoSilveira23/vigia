// Which image tags a release moves, and whether it becomes the repository's latest release.
// A release always gets its own version tag. It moves `X.Y` only when it is the highest release
// of that minor line, `X` only when it is the highest of that major line, and `latest` (the
// image tag and the GitHub release mark) only when it is the highest release of all. A fix to an
// older line therefore never moves a newer line's tags.
//
//   git tag -l 'v*.*.*' --merged origin/main | bun scripts/release-tags.ts v2.0.0
//
// prints `latest=true|false` and `tags=<space-separated tags>`, for $GITHUB_OUTPUT. It exits 1,
// printing nothing on standard output, when the tag is not vX.Y.Z or is not in the list read
// (an empty list included).

type Version = readonly [number, number, number];

const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The version of a `vX.Y.Z` tag; undefined for any other tag (pre-releases included). */
export function parseTag(tag: string): Version | undefined {
  const match = TAG.exec(tag);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export interface ReleaseTags {
  /** Image tags to push, without the image name. */
  readonly tags: readonly string[];
  /** Whether this is the highest release: the `latest` tag and the latest GitHub release. */
  readonly latest: boolean;
}

/**
 * The tags `tag` moves, given every release tag on main. The list must hold `tag` itself: an
 * empty list or one without it means the tags were not read, and the decision fails closed.
 */
export function releaseTags(tag: string, existing: readonly string[]): ReleaseTags {
  const version = parseTag(tag);
  if (!version) throw new Error("the tag is not of the form vX.Y.Z");
  if (!existing.includes(tag)) throw new Error("the tag is not in the list of tags on main");
  const others = existing.map(parseTag).filter((v): v is Version => v !== undefined);
  const highest = (same: (v: Version) => boolean) =>
    others.filter(same).every((v) => compare(v, version) <= 0);
  const [major, minor, patch] = version;
  const tags = [`${major}.${minor}.${patch}`];
  if (highest((v) => v[0] === major && v[1] === minor)) tags.push(`${major}.${minor}`);
  if (highest((v) => v[0] === major)) tags.push(`${major}`);
  const latest = highest(() => true);
  if (latest) tags.push("latest");
  return { tags, latest };
}

async function main(args: readonly string[]): Promise<number> {
  const tag = args[0] ?? "";
  if (args.length !== 1 || !parseTag(tag)) {
    console.error(
      "usage: git tag -l 'v*.*.*' --merged origin/main | bun scripts/release-tags.ts vX.Y.Z",
    );
    return 1;
  }
  const existing = (await Bun.stdin.text()).split(/\s+/).filter((t) => t !== "");
  try {
    const { tags, latest } = releaseTags(tag, existing);
    console.log(`latest=${latest}`);
    console.log(`tags=${tags.join(" ")}`);
    return 0;
  } catch (error) {
    console.error(`release-tags: ${(error as Error).message}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
