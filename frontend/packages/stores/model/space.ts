import type { NameKeeperPorts } from '@steady/task-sync/name-keeper'
import { LabelsStore, type LabelsApi } from './labels.ts'
import { ProjectsStore, type ProjectsApi } from './projects.ts'

/** What the stores ask of a space. Each client gives its own, and a test a fake one. */
export type SpaceApi = { projects: ProjectsApi; labels: LabelsApi }

/** What differs from client to client besides the data. */
export type SpacePorts = {
  /** Counts what is typed as input that is not saved, see `NameKeeperPorts.hold`. */
  hold: NonNullable<NameKeeperPorts['hold']>
  /** What to tell next to a name whose project was deleted while it was typed. */
  projectGone: string
}

/** The records of one space, the guest's or an account's. Another space has another store. */
export class SpaceStore<Place extends string = string> {
  readonly projects: ProjectsStore<Place>
  readonly labels: LabelsStore<Place>

  constructor(api: SpaceApi, ports: SpacePorts) {
    this.projects = new ProjectsStore(api.projects, ports)
    this.labels = new LabelsStore(api.labels, ports)
  }

  /** Follows the space until the returned stop is called; a file opened anew is watched anew. */
  watch() {
    const stops = [this.projects.watch(), this.labels.watch()]
    return () => stops.forEach((stop) => stop())
  }

  /** Gives up what is typed with the space. */
  end() {
    this.projects.names.end()
    this.labels.names.end()
  }
}
