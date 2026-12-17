import { withServerApi } from 'web/lib/api/server-api'

// The signed-in User's own calibration page.
export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const { username } = await api('me', {})
  return {
    redirect: { destination: `/${username}/performance`, permanent: false },
  }
})

export default function MyCalibrationPage() {
  return null
}
