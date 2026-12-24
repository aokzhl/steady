import type { DeletedLabel, LabelListItem, TaskLabel } from '@steady/task-sync'
import { labelNameProblem, takesLinks } from '@steady/task-sync/label'
import { createNameKeeper, type NameKeeper } from '@steady/task-sync/name-keeper'
import { action, computed, makeObservable, observableStruct } from 'mobx'
import { EntityMap } from './entity-map.ts'
import { Commands } from './command-runner.ts'
import { Label } from './label.ts'
import type { SpacePorts } from './space.ts'

/** The labels of a space, as `ProjectsApi`. */
export type LabelsApi = {
  watch(listener: (labels: readonly LabelListItem[] | null) => void): () => void
  /** Creates a label, or gives the one that has this name already. */
  create(name: string): Promise<TaskLabel>
  rename(label: string, name: string, basedOn: number): Promise<void>
  remove(label: string): Promise<DeletedLabel>
  undoRemove(deleted: DeletedLabel): Promise<void>
}

/** `Place` is where the user types a name of a label. */
export class LabelsStore<Place extends string = string> {
  private readonly items: EntityMap<LabelListItem, Label>
  /** Their order; null until they are known. */
  private ids: readonly string[] | null = null
  /** The name being typed, of a new label or of one that is renamed. */
  readonly names: NameKeeper<Place>
  private readonly api: LabelsApi
  private readonly commands = new Commands()
  private named: string | null = null

  constructor(api: LabelsApi, { hold }: SpacePorts) {
    this.api = api
    this.items = new EntityMap((data) => new Label(data, api, this.commands))
    this.names = createNameKeeper<Place>({
      create: async (name) => {
        this.named = (await api.create(name)).id
      },
      rename: api.rename,
      // A label Focus refused to create takes its name from nobody.
      problem: (name, renamed) =>
        labelNameProblem(
          name,
          this.data?.filter((label) => label.id === renamed || takesLinks(label)) ?? [],
          renamed,
        ),
      hold,
      gone: 'Метка удалена на другом устройстве.',
    })
    makeObservable<this, 'ids'>(this, {
      ids: observableStruct,
      all: computed,
      data: computed,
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

  /** The ones to offer for a task, as plain data: what a task gets is no model. */
  get offered() {
    return this.data?.filter(takesLinks) ?? []
  }
  /** Why the last command on a label was not carried out. */
  get problem() {
    return this.commands.problem
  }

  /** Creates a label for a task, or gives the one with this name. */
  create(name: string) {
    return this.api.create(name)
  }

  /** Gives once the label the last new name gave: a new one, or the one that had it already. */
  takeNamed() {
    const label = this.named
    this.named = null
    return label
  }

  receive(labels: readonly LabelListItem[]) {
    this.items.update(labels)
    this.ids = labels.map(({ id }) => id)
    this.names.know(labels)
  }

  /** As `ProjectsStore.watch`. */
  watch() {
    return this.api.watch((labels) => labels && this.receive(labels))
  }
}
