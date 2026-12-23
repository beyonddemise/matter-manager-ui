import { expect, test } from './fixtures'

/**
 * The beta notice (#510) in the built app: it opens once the app has started, says to export,
 * leaves the app usable once closed, and stays away only when the reader asked it to.
 */
test.use({ betaNotice: 'due' })

test('opens over the started app, and leaves it usable once understood', async ({ page }) => {
  await page.goto('/')
  // The role finds the dialog by its accessible name; its text and buttons are slotted into it
  // from the light DOM, so they are read and pressed on the `wa-dialog` host.
  const shown = page.getByRole('dialog', { name: 'Matter Manager is in beta' })
  const dialog = page.locator('beta-notice wa-dialog')
  await expect(shown).toBeVisible()
  await expect(dialog).toContainText('Export project')

  await dialog.getByRole('button', { name: 'I understand' }).click()
  await expect(shown).toBeHidden()
  // The app beneath takes pointer input again: its own navigation link goes somewhere. A closed
  // dialog still blocking clicks would fail here.
  await page.getByRole('link', { name: 'Devices' }).first().click()
  await expect(page).toHaveURL(/#\/devices$/)
  await expect(shown).toBeHidden()
})

test('comes back on the next start, unless "Don’t show this again" was ticked', async ({
  page,
}) => {
  await page.goto('/')
  // The role finds the dialog by its accessible name; its text and buttons are slotted into it
  // from the light DOM, so they are read and pressed on the `wa-dialog` host.
  const shown = page.getByRole('dialog', { name: 'Matter Manager is in beta' })
  const dialog = page.locator('beta-notice wa-dialog')
  await dialog.getByRole('button', { name: 'I understand' }).click()
  await expect(shown).toBeHidden()

  await page.reload()
  await expect(shown).toBeVisible()
  // By its label, as a person ticks it: Web Awesome draws its own box over the native input, so
  // Playwright's check() meets that box and never reaches the input beneath.
  const remember = dialog.getByRole('checkbox', { name: 'Don’t show this again on this device' })
  await dialog.getByText('Don’t show this again on this device').click()
  await expect(remember).toBeChecked()
  await dialog.getByRole('button', { name: 'I understand' }).click()
  await expect(shown).toBeHidden()

  await page.reload()
  await expect(page.locator('projects-view')).toBeVisible()
  await expect(shown).toBeHidden()
})
