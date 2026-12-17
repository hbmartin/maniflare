import { useState } from 'react'

import { adminOnly } from 'web/components/admin/admin-only'
import { AdminPage } from 'web/components/admin/admin-page'
import { Button } from 'web/components/buttons/button'
import { CopyLinkOrShareButton, CopyLinkRow } from 'web/components/buttons/copy-link-button'
import { SectionHeading } from 'web/components/layout/section-heading'
import { type Rating, StarRating } from 'web/components/reviews/stars'
import { ColorSection } from 'web/components/styles/colors'
import { AlertBox } from 'web/components/widgets/alert-box'
import { AmountInput } from 'web/components/widgets/amount-input'
import { ChoicesToggleGroup } from 'web/components/widgets/choices-toggle-group'
import { PlainTextInput, usePlainTextComposer } from 'web/components/composer/plain-text-composer'
import { ExpandingInput } from 'web/components/widgets/expanding-input'
import { Input } from 'web/components/widgets/input'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { Select } from 'web/components/widgets/select'
import ShortToggle from 'web/components/widgets/short-toggle'
import { RangeSlider, Slider } from 'web/components/widgets/slider'
import { emailError, TextField } from 'web/components/widgets/text-field'

// The parts pages are built from, in each style and state: an Admin's
// reference while building, so only Admins can open it.
export const getServerSideProps = adminOnly()

export default function StylePage() {
  return (
    <AdminPage
      title="Design system"
      description="The components pages are built from."
      url="/styles"
      trackPageView="styles page"
      className="gap-2"
    >
      <p className="text-ink-700">
        The parts pages are built from, in each style and state. How to write what goes in them is
        in <code>dev-docs/ui-style-guide.md</code>.
      </p>
      <ColorSection />
      <SectionHeading className="mt-6">Buttons</SectionHeading>
      <ButtonSection />
      <SectionHeading className="mt-6">Toggles</SectionHeading>
      <ToggleSection />
      <SectionHeading className="mt-6">Loading</SectionHeading>
      <div className="flex flex-wrap gap-2">
        <LoadingIndicator size="sm" />
        <LoadingIndicator size="md" />
        <LoadingIndicator />
      </div>
      <SectionHeading className="mt-6">Inputs</SectionHeading>
      <TextFieldExample />
      <div className="flex flex-wrap gap-2">
        <Input placeholder="Input" />
        <Input disabled placeholder="Input disabled=true" />
        <Input error placeholder="Input error=true" />
        <NumberInputExample />
      </div>
      <ExpandingInput className="w-full" placeholder="ExpandingInput (try typing a lot)" />
      <EditorExample />
      <SliderExample />
      <SectionHeading className="mt-6">Copy link</SectionHeading>
      <CopyLinkOrShareButton
        url="www.example.com"
        eventTrackingName={'copy styles link'}
        tooltip="Share"
      />
      <div />
      <CopyLinkRow url="www.example.com" eventTrackingName={'copy styles link'} />
      <SectionHeading className="mt-6">Other parts</SectionHeading>
      <Rating />
      <AlertBox title="Alert box">This is a warning.</AlertBox>
      <AlertBox title="Alert box with no text" />
    </AdminPage>
  )
}

function TextFieldExample() {
  const [email, setEmail] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [sent, setSent] = useState(false)
  return (
    <form
      noValidate
      className="max-w-md"
      onSubmit={(e) => {
        e.preventDefault()
        setSubmitted(true)
        setSent(!emailError(email))
      }}
    >
      <TextField
        label="Email"
        type="email"
        value={email}
        onChange={(value) => {
          setEmail(value)
          setSent(false)
        }}
        helper={sent ? 'Sent.' : 'The error waits until you leave the field or press Send.'}
        error={emailError(email)}
        submitted={submitted}
        success={sent}
        action={{ label: 'Send' }}
      />
    </form>
  )
}

function ButtonSection() {
  const [disabled, setDisabled] = useState(false)
  const [loading, setLoading] = useState(false)

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button disabled={disabled} loading={loading}>
          Primary (indigo)
        </Button>
        <Button disabled={disabled} loading={loading} color="gray-outline">
          Secondary (gray-outline)
        </Button>
        <Button disabled={disabled} loading={loading} color="gray-white">
          Ghost (gray-white)
        </Button>
        <Button disabled={disabled} loading={loading} color="red">
          Danger (red)
        </Button>
        <Button disabled={disabled} loading={loading} color="green">
          Bet YES (green)
        </Button>
        <Button disabled={disabled} loading={loading} color="red">
          Bet NO (red)
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={disabled} loading={loading} size="2xs">
          2xs
        </Button>
        <Button disabled={disabled} loading={loading} size="xs">
          xs
        </Button>
        <Button disabled={disabled} loading={loading} size="sm">
          sm
        </Button>
        <Button disabled={disabled} loading={loading}>
          md
        </Button>
        <Button disabled={disabled} loading={loading} size="lg">
          lg
        </Button>
        <Button disabled={disabled} loading={loading} size="xl">
          xl
        </Button>
        <Button disabled={disabled} loading={loading} size="2xl">
          2xl
        </Button>
      </div>
      <div className="text-ink-600 flex gap-4">
        <div className="flex items-center gap-2">
          Disable
          <ShortToggle on={disabled} setOn={setDisabled} />
        </div>
        <div className="flex items-center gap-2">
          Loading
          <ShortToggle on={loading} setOn={setLoading} />
        </div>
      </div>
    </>
  )
}

function ToggleSection() {
  const [on, setOn] = useState(false)
  const [choice, setChoice] = useState('TRINARY')
  const [color, setColor] = useState('indigo-dark')
  const [disabled, setDisabled] = useState(false)

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex items-center gap-2">
        ShortToggle
        <ShortToggle on={on} setOn={setOn} disabled={disabled} />
      </div>
      <div className="flex items-center gap-2">
        ChoicesToggleGroup
        <ChoicesToggleGroup
          currentChoice={choice}
          disabled={disabled}
          color={color as any}
          setChoice={setChoice as any}
          choicesMap={{
            'YES / NO / IDK ': 'TRINARY',
            'Single choice': 'FPTP',
            'Deluxe response': 'CERT',
            Perpetual: 'SUDO_NUMERIC',
          }}
        />
      </div>
      <div className="flex items-center gap-2">
        Select (native)
        <Select value={color} onChange={(e) => setColor(e.target.value)} disabled={disabled}>
          <option>indigo-dark</option>
          <option>indigo</option>
          <option>red</option>
          <option>green</option>
        </Select>
      </div>
      <div className="text-ink-600 flex items-center gap-2">
        Disable
        <ShortToggle on={disabled} setOn={setDisabled} />
      </div>
    </div>
  )
}

function NumberInputExample() {
  const [value, setValue] = useState<number>()
  return <AmountInput amount={value} onChangeAmount={setValue} />
}

function EditorExample() {
  const composer = usePlainTextComposer({
    defaultValue:
      'Plain text from plain-text-composer.tsx\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ',
  })
  return <PlainTextInput composer={composer} label="Example text" />
}

function SliderExample() {
  const [amount, setAmount] = useState<number>(0)
  const [low, setLow] = useState<number>(0)
  const [high, setHigh] = useState<number>(100)

  return (
    <>
      <Slider
        // min={0}
        // max={100}
        // color="green"
        amount={amount}
        onChange={setAmount}
      />
      <RangeSlider
        lowValue={low}
        highValue={high}
        setValues={(low, high) => {
          setLow(low)
          setHigh(high)
        }}
      />
    </>
  )
}

function Rating() {
  const [rating, setRating] = useState<number>()
  return <StarRating rating={rating as any} onClick={(rating: Rating) => setRating(rating)} />
}
