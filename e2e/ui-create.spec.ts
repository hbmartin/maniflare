import { join as joinPath } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// Stage 5, Create (Q25, Q24, Q14b): the four templates, the nudge to add
// rules, the Liquidity line, Add image, the cover image and the topics empty
// state.

const templates = [
  {
    name: 'Will blank by blank?',
    pattern: 'Will ___ by ___?',
    format: 'Yes or no',
    example: 'Will the sunflowers grow taller than Dad by August 1?',
    rules: 'Resolves YES if it happens by the date in the question, and NO if it hasn’t by then.',
  },
  {
    name: 'How many blank?',
    pattern: 'How many ___?',
    format: 'Number',
    example: 'How many pancakes will we eat at Sunday breakfast?',
    rules: 'Resolves by the final count, once it’s known.',
  },
  {
    name: 'Who will blank?',
    pattern: 'Who will ___?',
    format: 'Multiple choice',
    example: 'Who will win family game night on Friday?',
    rules:
      'Resolves to the answer that does it. If none of them does, the market is cancelled and every bet undone.',
  },
  {
    name: 'When will blank?',
    pattern: 'When will ___?',
    format: 'Date',
    example: 'When will the first tomato ripen in our garden?',
    rules: 'Resolves by the date it first happens, once it’s known.',
  },
]

const RULES_PLACEHOLDER =
  'Say how you’ll decide the result, and where you’ll check. Clear rules let members bet with confidence.'

const questionField = (page: Page) => page.getByRole('textbox', { name: 'Question', exact: true })
const rulesField = (page: Page) => page.locator('#rule-editor textarea')
const publishButton = (page: Page) => page.getByRole('button', { name: /^Create for / })

test('each template fills the question, answer format, rules and example', async ({ page }) => {
  await signIn(page, 'create-templates')
  await join(page, 'create-templates')
  await page.goto('/create')
  const question = questionField(page)
  const rules = rulesField(page)
  await expect(question).toHaveAttribute('placeholder', "What's your question?")
  await expect(page.getByRole('group', { name: 'Start from a template' })).toBeVisible()

  for (const template of templates) {
    const button = page.getByRole('button', { name: template.name, exact: true })
    await expect(button).toHaveText(template.pattern)
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(question).toHaveValue(template.pattern)
    await expect(question).toHaveAttribute('placeholder', template.example)
    await expect(page.locator('#question-hint')).toHaveText('Example · ' + template.example)
    await expect(page.getByRole('radio', { name: template.format, exact: true })).toBeChecked()
    await expect(rules).toHaveValue(template.rules)
  }

  await test.step('typing goes over the first blank', async () => {
    await page.getByRole('button', { name: templates[0].name, exact: true }).click()
    await expect(question).toBeFocused()
    await page.keyboard.type('Grandma visit')
    await expect(question).toHaveValue('Will Grandma visit by ___?')
  })

  await test.step('another template keeps the Member’s words', async () => {
    await page.getByRole('button', { name: templates[1].name, exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Number', exact: true })).toBeChecked()
    await expect(question).toHaveValue('Will Grandma visit by ___?')
    // The rules were still the last template's, so they follow.
    await expect(rules).toHaveValue(templates[1].rules)
    await rules.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' We count the plates.')
    await page.getByRole('button', { name: templates[0].name, exact: true }).click()
    await expect(rules).toHaveValue(templates[1].rules + ' We count the plates.')
  })

  await test.step('a blank left in the question stops publishing', async () => {
    await publishButton(page).click()
    await expect(page.getByText('Replace each ___ with your own words.')).toBeVisible()
    await expect(question).toBeFocused()
    await expect(page).toHaveURL(/\/create$/)
  })

  await test.step('a template asks before it clears answers the Member wrote', async () => {
    await page.getByRole('button', { name: templates[2].name, exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Multiple choice', exact: true })).toBeChecked()
    await page.locator('#answer-input-0').fill('Ada')
    await page.locator('#answer-input-1').fill('Grace')

    const yesNo = page.getByRole('button', { name: templates[0].name, exact: true })
    const dialog = page.getByRole('dialog', { name: 'Switch to Yes or no?' })
    await yesNo.click()
    await expect(dialog.getByText('Your 2 answers will be cleared.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Keep my draft' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Keep my draft' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('radio', { name: 'Multiple choice', exact: true })).toBeChecked()
    await expect(page.locator('#answer-input-0')).toHaveValue('Ada')

    await yesNo.click()
    await dialog.getByRole('button', { name: 'Switch and clear' }).click()
    await expect(page.getByRole('radio', { name: 'Yes or no', exact: true })).toBeChecked()
  })

  await test.step('Liquidity in one line, and a labelled Add image', async () => {
    await expect(page.getByRole('combobox', { name: 'Liquidity', exact: true })).toHaveValue('100')
    await expect(page.locator('#liquidity-hint')).toHaveText(
      '· more liquidity means steadier chances'
    )
    const form = page.getByRole('form', { name: 'Create market' })
    await expect(form).not.toContainText(/\b(ante|starting funds|subsid\w*|pool)\b/i)

    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Add image', exact: true }).click()
    await (
      await chooser
    ).setFiles([
      joinPath(__dirname, '../web/public/logo.png'),
      joinPath(__dirname, '../web/public/logo-banner.png'),
    ])
    // Each image goes in as its address, on a line of its own.
    await expect(rules).toHaveValue(/\n\S+\/media\/\S+\n\S+\/media\/\S+\n$/)
  })
})

test('a template’s starter rules go when the answer format changes, the Member’s stay', async ({
  page,
}) => {
  await signIn(page, 'create-format-rules')
  await join(page, 'create-format-rules')
  await page.goto('/create')
  const rules = rulesField(page)
  const yesNo = page.getByRole('radio', { name: 'Yes or no', exact: true })
  const choice = page.getByRole('radio', { name: 'Multiple choice', exact: true })

  // "Resolves to the answer that does it" says nothing of a yes/no market.
  await page.getByRole('button', { name: templates[2].name, exact: true }).click()
  await expect(choice).toBeChecked()
  await expect(rules).toHaveValue(templates[2].rules)
  await yesNo.click()
  await expect(yesNo).toBeChecked()
  await expect(rules).toHaveValue('')

  await rules.fill('Resolves YES if the home team wins.')
  await choice.click()
  await expect(choice).toBeChecked()
  await expect(rules).toHaveValue('Resolves YES if the home team wins.')
})

test('publishing a market without rules asks first', async ({ page }) => {
  await signIn(page, 'create-rules')
  const { username } = await join(page, 'create-rules')
  await page.goto('/create')
  const rules = rulesField(page)
  // The placeholder says why rules matter.
  await expect(rules).toHaveAttribute('placeholder', RULES_PLACEHOLDER)

  await questionField(page).fill('Will the hens lay a dozen eggs by Friday?')
  const dialog = page.getByRole('dialog', { name: 'Publish without rules?' })
  // The dialog's own box is empty; its panel is what shows.
  const asks = dialog.getByRole('heading', { name: 'Publish without rules?', exact: true })
  await publishButton(page).click()
  await expect(asks).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Add rules', exact: true })).toBeFocused()

  await test.step('Add rules goes back to the rules', async () => {
    await dialog.getByRole('button', { name: 'Add rules', exact: true }).click()
    await expect(asks).toBeHidden()
    await expect(rules).toBeFocused()
    await expect(page).toHaveURL(/\/create$/)
  })

  await test.step('Publish anyway publishes it', async () => {
    await publishButton(page).click()
    await expect(asks).toBeVisible()
    await dialog.getByRole('button', { name: 'Publish anyway', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/${username}/will-the-hens-lay-a-dozen-eggs`))
  })

  await test.step('with rules, or as a poll, it publishes straight away', async () => {
    await page.goto('/create')
    await questionField(page).fill('Will the plums be ripe by Sunday?')
    await rules.click()
    await page.keyboard.type('Resolves YES if Grandma picks a ripe plum by Sunday.')
    await publishButton(page).click()
    await expect(page).toHaveURL(new RegExp(`/${username}/will-the-plums-be-ripe`))
    await expect(dialog).toHaveCount(0)

    await page.goto('/create')
    await questionField(page).fill('Where should we go for the picnic?')
    await page.getByRole('radio', { name: 'Poll', exact: true }).check()
    await expect(rules).toHaveAttribute(
      'placeholder',
      'Give members context before they vote (optional)'
    )
    await page.getByRole('textbox', { name: 'Option 1', exact: true }).fill('The lake')
    await page.getByRole('textbox', { name: 'Option 2', exact: true }).fill('The woods')
    await publishButton(page).click()
    await expect(page).toHaveURL(new RegExp(`/${username}/where-should-we-go-for-the-picnic`))
    await expect(dialog).toHaveCount(0)
  })
})

test('a cover image uploaded on Create stays with the form and tops the new market', async ({
  page,
}) => {
  await signIn(page, 'create-cover')
  const { username } = await join(page, 'create-cover')
  await page.goto('/create')
  await questionField(page).fill('Will the owls nest in the barn by June?')
  await rulesField(page).click()
  await page.keyboard.type('Resolves YES if an owl nests in the barn by June 1.')

  const cover = page.getByRole('group', { name: 'Cover', exact: true })
  const photo = cover.locator('img')
  const upload = async (button: string, file: string) => {
    const chooser = page.waitForEvent('filechooser')
    await cover.getByRole('button', { name: button, exact: true }).click()
    await (await chooser).setFiles(joinPath(__dirname, '../web/public', file))
  }
  const uploaded = /^\/media\/user-images\/[\w-]+\/[\w-]+\.png$/

  await upload('Upload cover image', 'logo.png')
  // The photo takes the emoji's place, as it will on the card.
  await expect(photo).toHaveAttribute('src', uploaded)
  const first = await photo.getAttribute('src')
  await upload('Replace image', 'logo-banner.png')
  await expect(photo).not.toHaveAttribute('src', first!)
  await expect(photo).toHaveAttribute('src', uploaded)
  const src = (await photo.getAttribute('src'))!

  await test.step('it autosaves with the rest of the form, and can be removed', async () => {
    await page.reload()
    await expect(photo).toHaveAttribute('src', src)
    await cover.getByRole('button', { name: 'Remove image', exact: true }).click()
    await expect(photo).toHaveCount(0)
    await expect(cover.getByRole('button', { name: 'Upload cover image' })).toBeVisible()
  })

  await test.step('the new market wears it, as its banner and beside its question', async () => {
    await upload('Upload cover image', 'logo.png')
    await expect(photo).toHaveAttribute('src', uploaded)
    const published = (await photo.getAttribute('src'))!
    await publishButton(page).click()
    await expect(page).toHaveURL(new RegExp(`/${username}/will-the-owls-nest-in-the-barn`))
    await expect(page.locator('[data-market-cover] img')).toHaveAttribute('src', published)
    const banner = page.locator(`article img[src="${published}"]`).first()
    await expect(banner).toBeVisible()
    expect(await banner.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  })
})

test('with no topics in the Club, Create offers to make the first', async ({ page }) => {
  await signIn(page, 'create-topics')
  await join(page, 'create-topics')
  // Other specs may have made topics: show this Member a Club with none.
  await page.route(
    (url) => url.pathname.endsWith('/search-groups') && url.searchParams.get('limit') === '1',
    (route) => route.fulfill({ json: { full: [], lite: [] } })
  )
  await page.goto('/create')
  await expect(page.getByText('No topics yet', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add topics' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Create one', exact: true }).click()
  const topicName = page.getByRole('dialog').getByLabel('Topic name')
  await topicName.fill('Create spec allotment')
  await page.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click()
  await expect(topicName).toBeHidden()
  // The new topic is on the market, and topics can be changed from here on.
  await expect(page.getByRole('link', { name: /Create spec allotment/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit topics', exact: true })).toBeVisible()
  await expect(page.getByText('No topics yet', { exact: true })).toHaveCount(0)
})
