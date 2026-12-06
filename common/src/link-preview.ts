// The editor's link cards. The API reads them (fetch-link-preview).
export type LinkPreview = {
  image?: string
  url: string
  title: string
  description?: string
  siteName?: string
}

export type LinkPreviews = { [url: string]: LinkPreview }
