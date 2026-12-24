import type { ProjectColor, ProjectListItem } from '@steady/task-sync'
import { createNameKeeper, type NameKeeper } from '@steady/task-sync/name-keeper'
import { projectNameProblem, takesTasks } from '@steady/task-sync/project'
import { action, computed, makeObservable, observableStruct } from 'mobx'
import { EntityMap } from './entity-map.ts'
import { Commands } from './command-runner.ts'
import { Project } from './project.ts'
import type { SpacePorts } from './space.ts'

/** The projects of a space: over IPC on the Mac, from the open file on the phone. */
export type ProjectsApi = {
  /** Null tells that they cannot be read. */
  watch(listener: (projects: readonly ProjectListItem[] | null) => void): () => void
  create(name: string): Promise<unknown>
  rename(project: string, name: string, basedOn: number): Promise<void>
  setColor(project: string, color: ProjectColor | null): Promise<void>
  archive(project: string): Promise<void>
  restore(project: string): Promise<void>
}

/** `Place` is where the user types a name of a project. */
export class ProjectsStore<Place extends string = string> {
  private readonly items: EntityMap<ProjectListItem, Project>
  /** Their order; null until they are known. */
  private ids: readonly string[] | null = null
  /** The name being typed, of a new project or of one that is renamed. */
  readonly names: NameKeeper<Place>
  private readonly api: ProjectsApi
  private readonly commands = new Commands()

  constructor(api: ProjectsApi, { hold, projectGone }: SpacePorts) {
    this.api = api
    this.items = new EntityMap((data) => new Project(data, api, this.commands))
    this.names = createNameKeeper<Place>({
      create: api.create,
      rename: api.rename,
      problem: projectNameProblem,
      hold,
      gone: projectGone,
    })
    makeObservable<this, 'ids'>(this, {
      ids: observableStruct,
      all: computed,
      data: computed,
      active: computed,
      archived: computed,
      offered: computed,
      receive: action,
    })
  }

  /** Every one in order; null until they are known. */
  get all() {
    return this.ids && this.items.pick(this.ids)
  }
  /** The same as plain data, for the screens that are not on the stores yet. */
  get data() {
    return this.all?.map(({ data }) => data) ?? null
  }
  find(id: string | null) {
    return this.items.get(id)
  }

  get active() {
    return this.all?.filter((project) => !project.archived) ?? []
  }
  get archived() {
    return this.all?.filter((project) => project.archived) ?? []
  }
  /** The ones to offer for a task, as plain data: what a task gets is no model. */
  get offered() {
    return this.data?.filter(takesTasks) ?? []
  }
  /** Why the last command on a project was not carried out. */
  get problem() {
    return this.commands.problem
  }

  receive(projects: readonly ProjectListItem[]) {
    this.items.update(projects)
    this.ids = projects.map(({ id }) => id)
    this.names.know(projects)
  }

  /** Follows them until the returned stop is called. The list of tasks tells that they cannot be read. */
  watch() {
    return this.api.watch((projects) => projects && this.receive(projects))
  }
}
