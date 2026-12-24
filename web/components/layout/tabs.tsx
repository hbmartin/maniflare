import clsx from 'clsx'
import { useRouter } from 'next/router'
import { parseAsString, useQueryState } from 'nuqs'

import { KeyboardEvent, ReactNode, useEffect, useId, useRef } from 'react'
import { track } from 'web/lib/service/analytics'
import { Col } from './col'
import { Tooltip } from 'web/components/widgets/tooltip'
import { Row } from 'web/components/layout/row'
import { Carousel } from 'web/components/widgets/carousel'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useEvent } from 'client-common/hooks/use-event'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useSlidingIndicator } from 'web/components/motion/sliding-indicator'

export type Tab = {
  title: string
  titleElement?: ReactNode
  content: ReactNode
  stackedTabIcon?: ReactNode
  inlineTabIcon?: ReactNode
  tooltip?: string
  prerender?: boolean
  className?: string
  queryString?: string
}

type TabProps = {
  tabs: Tab[]
  labelClassName?: string
  onClick?: (tabTitleOrQueryTitle: string, index: number) => void
  className?: string
  labelsParentClassName?: string
  trackingName?: string
  // Default is to lazy render tabs as they are selected. If true, it will render all tabs at once.
  renderAllTabs?: boolean
  // A tab with no other to switch to is a heading over what it shows. The row
  // of tabs takes the heading's place when a second tab comes, and what the
  // first shows stays mounted through the change.
  headingWhenAlone?: boolean
}

const SELECTED_TAB = '[role="tab"][aria-selected="true"]'

/** Arrow keys, Home and End move between tabs and select the one reached. */
function onTabKeyDown(
  e: KeyboardEvent<HTMLElement>,
  activeIndex: number,
  count: number,
  activateTab: (index: number) => void,
  focusTab: (index: number) => void
) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return

  e.preventDefault()
  const nextIndex =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? count - 1
        : e.key === 'ArrowRight'
          ? (activeIndex + 1) % count
          : (activeIndex - 1 + count) % count

  activateTab(nextIndex)
  focusTab(nextIndex)
}

export function ControlledTabs(props: TabProps & { activeIndex: number }) {
  const {
    tabs,
    activeIndex,
    labelClassName,
    onClick,
    className,
    renderAllTabs,
    labelsParentClassName,
    trackingName,
    headingWhenAlone,
  } = props

  const alone = !!headingWhenAlone && tabs.length === 1
  // The only tab there is, is the one shown.
  const shownIndex = alone ? 0 : activeIndex
  const headingId = useId()
  const hasRenderedIndexRef = useRef(new Set<number>())
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const underline = useRef<HTMLSpanElement>(null)
  hasRenderedIndexRef.current.add(shownIndex)
  useSlidingIndicator(underline, SELECTED_TAB, activeIndex)

  const focusTab = (index: number) => {
    requestAnimationFrame(() => tabRefs.current[index]?.focus())
  }

  return (
    <>
      {alone && (
        // As tall as the row of tabs, so nothing moves when they come.
        <div className={clsx('border-ink-200 flex min-h-11 items-center border-b', className)}>
          <h2 id={headingId} className="text-ink-900 text-base font-semibold">
            {tabs[0].titleElement ?? tabs[0].title}
          </h2>
        </div>
      )}
      <Carousel
        role="tablist"
        // Kept in the page while the heading stands in for it, so the panel
        // below keeps its place in the tree, and its state.
        hidden={alone}
        className={clsx('border-ink-200 border-b', className)}
        // Positioned, for the underline that slides between the tabs.
        labelsParentClassName={clsx('relative', labelsParentClassName ?? 'gap-4')}
        aria-label="Tabs"
      >
        {tabs.map((tab, i) => (
          <button
            type="button"
            key={tab.queryString ?? tab.title}
            ref={(el) => {
              tabRefs.current[i] = el
            }}
            role="tab"
            id={`controlled-tab-${i}`}
            aria-selected={activeIndex === i}
            aria-controls={`controlled-tabpanel-${i}`}
            tabIndex={activeIndex === i ? 0 : -1}
            onClick={() => {
              onClick?.(tab.queryString?.toLowerCase() ?? tab.title.toLowerCase(), i)

              if (trackingName) {
                track(trackingName, {
                  tab: tab.title,
                })
              }
            }}
            onKeyDown={(e) =>
              onTabKeyDown(
                e,
                activeIndex,
                tabs.length,
                (index) =>
                  onClick?.(
                    tabs[index].queryString?.toLowerCase() ?? tabs[index].title.toLowerCase(),
                    index
                  ),
                focusTab
              )
            }
            className={clsx(
              // Underline tabs: the view shown has the accent's underline.
              activeIndex === i
                ? 'border-primary-600 text-primary-700'
                : 'text-ink-600 hover:border-ink-300 hover:text-ink-900 border-transparent',
              'mr-4 inline-flex min-h-11 cursor-pointer flex-row items-center gap-1 whitespace-nowrap border-b-2 px-1 py-3 text-sm font-medium',
              labelClassName,
              'shrink-0'
            )}
          >
            <Col className={clsx(!!tab.stackedTabIcon && activeIndex !== i && 'opacity-85')}>
              <Tooltip text={tab.tooltip}>
                {tab.stackedTabIcon && <Row className="justify-center">{tab.stackedTabIcon}</Row>}
                <Row className={'items-center'}>
                  {tab.titleElement ?? tab.title}
                  {tab.inlineTabIcon}
                </Row>
              </Tooltip>
            </Col>
          </button>
        ))}
        <span
          ref={underline}
          aria-hidden
          className="motion-indicator bg-primary-600 bottom-0 h-0.5"
        />
      </Carousel>
      {tabs
        .map((tab, i) => ({ tab, i }))
        .filter(
          ({ tab, i }) => renderAllTabs || tab.prerender || hasRenderedIndexRef.current.has(i)
        )
        .map(({ tab, i }) => (
          <div
            role={alone ? 'region' : 'tabpanel'}
            id={`controlled-tabpanel-${i}`}
            aria-labelledby={alone ? headingId : `controlled-tab-${i}`}
            key={i}
            className={clsx(i === shownIndex ? 'contents' : 'hidden', tab.className)}
          >
            {tab.content}
          </div>
        ))}
    </>
  )
}

export function UncontrolledTabs(props: TabProps & { defaultIndex?: number }) {
  const { defaultIndex, onClick, ...rest } = props
  const [activeIndex, setActiveIndex] = usePersistentInMemoryState(
    defaultIndex ?? 0,
    `tab-${props.trackingName}-${props.tabs[0]?.title}`
  )
  if ((defaultIndex ?? 0) > props.tabs.length - 1) {
    console.error('default index greater than tabs length')
  }
  return (
    <ControlledTabs
      {...rest}
      activeIndex={activeIndex}
      onClick={(titleOrQueryTitle, i) => {
        setActiveIndex(i)
        onClick?.(titleOrQueryTitle, i)
      }}
    />
  )
}

const tabKey = (tab: Tab) => (tab.queryString ?? tab.title).toLowerCase()

export const useTabQueryState = (key = 'tab') => useQueryState(key, parseAsString)

export function QueryUncontrolledTabs(
  props: TabProps & {
    defaultIndex?: number
    scrollToTop?: boolean
    saveTabInLocalStorageKey?: string
    tabInUrlKey?: string
  }
) {
  const {
    tabs,
    onClick,
    scrollToTop,
    saveTabInLocalStorageKey,
    tabInUrlKey = 'tab',
    ...rest
  } = props
  const [queryTab, setSelectedTab] = useTabQueryState(tabInUrlKey)
  // nuqs reads no query while the server renders (Next loads its router
  // import from node_modules, with a router context nothing fills), so the
  // server showed the first tab and the browser the chosen one. Next's own
  // router has the query in both places.
  const routerTab = useRouter().query[tabInUrlKey]
  const selectedTab = queryTab ?? (typeof routerTab === 'string' ? routerTab.toLowerCase() : null)
  const selectedIndex = tabs.findIndex((tab) => tabKey(tab) === selectedTab)
  const [savedTab, setSavedTab, storageReady] = usePersistentLocalState<
    string | number | undefined
  >(undefined, saveTabInLocalStorageKey ?? '')
  // An older numeric index may point to a different tab after the list changes.
  const savedIndex =
    saveTabInLocalStorageKey && typeof savedTab === 'string'
      ? tabs.findIndex((tab) => tabKey(tab) === savedTab)
      : -1
  const defaultIndex = tabs[props.defaultIndex ?? 0] ? (props.defaultIndex ?? 0) : 0
  const activeIndex =
    selectedIndex >= 0 ? selectedIndex : savedIndex >= 0 ? savedIndex : defaultIndex
  const activeTab = tabs[activeIndex]
  const activeTitle = activeTab?.queryString ?? activeTab?.title
  const activeKey = activeTab && tabKey(activeTab)
  const onTabChange = useEvent(onClick)

  useEffect(() => {
    if (activeTitle !== undefined) onTabChange(activeTitle, activeIndex)
  }, [activeTitle, activeIndex, onTabChange])

  useEffect(() => {
    if (saveTabInLocalStorageKey && storageReady && activeKey !== undefined) {
      setSavedTab(activeKey)
    }
  }, [saveTabInLocalStorageKey, storageReady, activeKey, setSavedTab])
  return (
    <ControlledTabs
      {...rest}
      tabs={tabs}
      activeIndex={activeIndex}
      onClick={(title) => {
        if (scrollToTop) window.scrollTo({ top: 0 })
        void setSelectedTab(title)
      }}
    />
  )
}

// legacy code that didn't know about any other kind of tabs imports this
export const Tabs = UncontrolledTabs
