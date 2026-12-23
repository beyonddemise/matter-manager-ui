/**
 * The beta notice (#510): a dialog over the app once it has started, saying it is a beta, that data
 * can be lost, and to export projects often.
 *
 * The shell decides whether it opens (`beta-notice-state.ts`) and renders it only inside the main
 * view, so it never covers a startup screen. Every way out (the button, Escape, the close button)
 * ends in the dialog's own `wa-after-hide`, which hands the shell one `beta-notice-close` carrying
 * the checkbox, so a choice is never lost to how the reader closed it.
 *
 * @module
 */
import { msg, updateWhenLocaleChanges } from '@lit/localize'
import { html, LitElement, type TemplateResult } from 'lit'

/** What `beta-notice-close` carries: whether the reader ticked "Don't show this again". */
export interface BetaNoticeCloseDetail {
  readonly remember: boolean
}

/** The dialog. See the module comment. */
export class BetaNotice extends LitElement {
  /** Light DOM, so Web Awesome's global utility classes reach this markup. See `app-shell.ts`. */
  protected override createRenderRoot(): HTMLElement {
    return this
  }

  static override properties = {
    open: { type: Boolean },
    remember: { state: true },
  }

  declare open: boolean
  /** Whether "Don't show this again" is ticked. */
  declare remember: boolean

  constructor() {
    super()
    updateWhenLocaleChanges(this)
    this.open = false
    this.remember = false
  }

  /** Hands the choice over once the dialog has finished hiding, however it was closed. */
  private onHidden(event: Event): void {
    // Only the dialog's own hide: the checkbox inside it can fire the same event.
    if (event.target !== event.currentTarget) return
    const detail: BetaNoticeCloseDetail = { remember: this.remember }
    this.dispatchEvent(
      new CustomEvent('beta-notice-close', { detail, bubbles: true, composed: true }),
    )
  }

  override render(): TemplateResult {
    return html`
      <wa-dialog
        data-beta-notice
        label=${msg('Matter Manager is in beta')}
        ?open=${this.open}
        @wa-after-hide=${(event: Event) => this.onHidden(event)}
      >
        <div class="wa-stack wa-gap-m">
          <p>
            ${msg(
              'Matter Manager is still being built. An update, a bug, clearing this browser’s data or losing this device can lose what you have recorded.',
            )}
          </p>
          <p>
            ${msg(
              'Export your projects often: on the Projects page, choose Export project for each one. The zip file holds every device, its setup codes and its plans, and Matter Manager can import it again.',
            )}
          </p>
          <wa-checkbox
            data-beta-remember
            .checked=${this.remember}
            @change=${(event: Event) => {
              this.remember = (event.currentTarget as { checked?: boolean }).checked === true
            }}
          >
            ${msg('Don’t show this again on this device')}
          </wa-checkbox>
        </div>
        <wa-button
          slot="footer"
          data-beta-understood
          variant="brand"
          autofocus
          @click=${() => {
            this.open = false
          }}
        >
          ${msg('I understand')}
        </wa-button>
      </wa-dialog>
    `
  }
}

customElements.define('beta-notice', BetaNotice)
