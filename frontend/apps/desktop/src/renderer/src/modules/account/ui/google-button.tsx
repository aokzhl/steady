import { observer } from 'mobx-react-lite'

import type { AccountDialog } from '../model/account-dialog'
import { Alert } from './account-fields'

// Longer than what Vite puts into the script itself: the policy of the page takes images only from the app.
const mark = new URL('./google-g.svg', import.meta.url).href

/**
 * The ways in without a password, over the form: Apple takes the next row. The button is as Google asks, see
 * `.google-button`.
 */
export const GoogleButton = observer(function GoogleButton({ dialog }: { dialog: AccountDialog }) {
  const { google, checkGoogle, isBusy } = dialog
  return (
    <>
      <div className="grid gap-2">
        <button
          type="button"
          className="google-button"
          aria-disabled={isBusy || undefined}
          onClick={() => {
            if (isBusy) return
            dialog.login.reset()
            void checkGoogle.run()
          }}
        >
          <img src={mark} alt="" width={20} height={20} />
          Продолжить с Google
        </button>
        {google.problem && <Alert>{google.problem}</Alert>}
      </div>
      <p className="provider-divider">или по email</p>
    </>
  )
})
