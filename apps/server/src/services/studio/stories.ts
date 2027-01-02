import type {
  DecideStudioStoriesRequest,
  StudioDoc,
  StudioStory,
  StudioView,
  UpdateStudioStoryRequest,
} from "@codefactory/contracts";
import { conflict, notFound } from "../errors";
import type { StudioService } from "./studio-service";

/** Every story of the backlog, with where it sits. */
export function allStories(doc: StudioDoc) {
  return doc.domains.flatMap((domain) =>
    domain.capabilities.flatMap((capability) =>
      capability.epics.flatMap((epic) =>
        epic.stories.map((story) => ({ domain, capability, epic, story })),
      ),
    ),
  );
}

/** The backlog with `change` applied to each story (return the story unchanged to skip it). */
export function mapStories(doc: StudioDoc, change: (s: StudioStory) => StudioStory): StudioDoc {
  return {
    ...doc,
    domains: doc.domains.map((d) => ({
      ...d,
      capabilities: d.capabilities.map((c) => ({
        ...c,
        epics: c.epics.map((e) => ({ ...e, stories: e.stories.map(change) })),
      })),
    })),
  };
}

/**
 * The person's decisions on the backlog: edit a story (title, summary, acceptance criteria),
 * accept or reject it, or decide on several at once. A story handed to the factory no longer
 * changes here: its issue is where it's tracked.
 */
export class StudioStories {
  constructor(private readonly studio: StudioService) {}

  update(projectId: string, storyId: string, req: UpdateStudioStoryRequest): StudioView {
    const found = allStories(this.studio.doc(projectId)).find((s) => s.story.id === storyId);
    if (!found) throw notFound(`No story ${storyId}`, "studio_story_not_found");
    if (found.story.status === "handed") {
      throw conflict(
        "This story was handed to the factory and can't change here",
        "studio_story_handed",
      );
    }
    this.studio.update(projectId, (doc) =>
      mapStories(doc, (s) =>
        s.id === storyId
          ? {
              ...s,
              ...(req.title !== undefined ? { title: req.title } : {}),
              ...(req.summary !== undefined ? { summary: req.summary } : {}),
              ...(req.acceptanceCriteria !== undefined
                ? { acceptanceCriteria: req.acceptanceCriteria }
                : {}),
              ...(req.status !== undefined ? { status: req.status } : {}),
            }
          : s,
      ),
    );
    return this.studio.view(projectId);
  }

  decide(projectId: string, req: DecideStudioStoriesRequest): StudioView {
    const wanted = new Set(req.storyIds);
    this.studio.update(projectId, (doc) =>
      mapStories(doc, (s) =>
        wanted.has(s.id) && s.status !== "handed" ? { ...s, status: req.status } : s,
      ),
    );
    return this.studio.view(projectId);
  }
}
