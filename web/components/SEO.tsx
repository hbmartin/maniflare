import Head from 'next/head'

import { useInstance } from 'web/lib/instance'

// The page's title and description, and what a link to it unfurls as.
// Pages are members-only, so `url` is only the page's path.

export function SEO(props: {
  title: string
  description: string
  url?: string
  image?: string
  /** Lets crawlers (Facebook, LinkedIn) render the image on first share */
  imageSize?: { width: number; height: number }
  imageAlt?: string
  shouldIgnore?: boolean
}) {
  const { title, description, image, imageSize, imageAlt, shouldIgnore } = props
  const { name } = useInstance()

  const imageUrl = image

  return (
    <Head>
      <title>{`${title} | ${name}`}</title>

      <meta
        property="og:title"
        name="twitter:title"
        content={title}
        key="title"
      />
      <meta name="description" content={description} key="description1" />
      <meta
        property="og:description"
        name="twitter:description"
        content={description}
        key="description2"
      />
      {shouldIgnore && <meta name="robots" content="noindex, nofollow" />}

      {imageUrl && (
        <>
          <meta property="og:image" content={imageUrl} key="image1" />
          {imageSize && (
            <meta
              property="og:image:width"
              content={String(imageSize.width)}
              key="image-width"
            />
          )}
          {imageSize && (
            <meta
              property="og:image:height"
              content={String(imageSize.height)}
              key="image-height"
            />
          )}
          {imageAlt && (
            <meta
              property="og:image:alt"
              name="twitter:image:alt"
              content={imageAlt}
              key="image-alt"
            />
          )}
          <meta name="twitter:card" content="summary_large_image" key="card" />
          <meta name="twitter:image" content={imageUrl} key="image2" />
        </>
      )}
    </Head>
  )
}
