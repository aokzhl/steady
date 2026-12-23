import { Storage } from '@op-engineering/op-sqlite'

const key = 'theme'
let opened: Storage | null = null
/** What belongs to the phone and to nobody's tasks, in a file of its own. */
const storage = () => (opened ??= new Storage({ name: 'settings.sqlite' }))

/** Read at once: the first frame of the app is drawn in the theme already. */
export const readKeptTheme = (): string | undefined => storage().getItemSync(key)

export const keepTheme = (theme: string): void => storage().setItemSync(key, theme)
