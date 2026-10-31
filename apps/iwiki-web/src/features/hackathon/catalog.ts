export interface HackathonProject {
  slug: string;
  name: string;
  summary: string;
  team: string;
  edition: string;
  category: string;
  technologies: string[];
  award?: string;
  cover?: string;
  screenshots?: { src: string; caption: string }[];
  videos?: { title: string; url: string }[];
  demoUrl?: string;
  sourceUrl?: string;
  documentUrl?: string;
  featured?: boolean;
  sections: { title: string; paragraphs: string[] }[];
}

/** Internal links resolve through RouterLink; external destinations must use HTTPS. */
export function safeLink(value?: string): string | undefined {
  if (!value || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return undefined;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

export function validateProjects(projects: readonly HackathonProject[]): void {
  const slugs = new Set<string>();
  for (const project of projects) {
    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project.slug) ||
      slugs.has(project.slug)
    )
      throw new Error(`Invalid or duplicate slug: ${project.slug}`);
    slugs.add(project.slug);
    for (const key of [
      "name",
      "summary",
      "team",
      "edition",
      "category",
    ] as const) {
      if (!project[key]?.trim())
        throw new Error(`Missing ${key}: ${project.slug}`);
    }
    for (const key of [
      "demoUrl",
      "sourceUrl",
      "documentUrl",
      "cover",
    ] as const) {
      if (project[key] !== undefined && !safeLink(project[key]))
        throw new Error(`Invalid ${key}: ${project.slug}`);
    }
    for (const screenshot of project.screenshots ?? []) {
      if (!safeLink(screenshot.src) || !screenshot.caption.trim())
        throw new Error(`Invalid screenshot: ${project.slug}`);
    }
    if ((project.videos?.length ?? 0) > 10) throw new Error(`Too many videos: ${project.slug}`);
    for (const video of project.videos ?? []) {
      if (!safeLink(video.url) || !video.title.trim() || video.title.length > 200)
        throw new Error(`Invalid video: ${project.slug}`);
    }
  }
}

export function filterProjects(
  projects: readonly HackathonProject[],
  filters: { q?: string; edition?: string; category?: string } = {},
): HackathonProject[] {
  const query = filters.q?.trim().toLocaleLowerCase() ?? "";
  return projects.filter(
    (project) =>
      (!filters.edition || project.edition === filters.edition) &&
      (!filters.category || project.category === filters.category) &&
      (!query ||
        [
          project.name,
          project.summary,
          project.team,
          project.award,
          ...project.technologies,
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query)),
  );
}

export interface HackathonRecord extends HackathonProject {
  status: "draft" | "published" | "archived";
  sortOrder: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export type HackathonInput = HackathonProject &
  Pick<HackathonRecord, "status" | "sortOrder">;
