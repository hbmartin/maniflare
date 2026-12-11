export const BRANDING_ASSET_PATHS = {
  logo: '/media/branding/logo',
  favicon: '/media/branding/favicon',
}

export type BrandingAsset = keyof typeof BRANDING_ASSET_PATHS

export type BrandingAssetVars = {
  INSTANCE_LOGO_FILE?: string
  INSTANCE_FAVICON_FILE?: string
}

export function getBrandingAsset(
  vars: BrandingAssetVars,
  asset: BrandingAsset
) {
  const value =
    asset === 'logo' ? vars.INSTANCE_LOGO_FILE : vars.INSTANCE_FAVICON_FILE
  const filename = typeof value === 'string' ? value.trim() : undefined
  if (!filename) return undefined
  const extension = filename.match(
    /^[a-z0-9][a-z0-9._-]*\.(png|webp|ico)$/i
  )?.[1]
  switch (extension?.toLowerCase()) {
    case 'png':
      return { key: `branding/${filename}`, contentType: 'image/png' }
    case 'webp':
      if (asset === 'logo')
        return { key: `branding/${filename}`, contentType: 'image/webp' }
      break
    case 'ico':
      if (asset === 'favicon')
        return { key: `branding/${filename}`, contentType: 'image/x-icon' }
      break
  }
  return undefined
}
