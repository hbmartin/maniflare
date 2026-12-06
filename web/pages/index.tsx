import type { GetServerSideProps } from 'next'

// Only members get this far (the Worker sends anyone else to sign-in), and a
// member's front page is their home feed.
export const getServerSideProps: GetServerSideProps = async () => ({
  redirect: { destination: '/home', permanent: false },
})

export default function Index() {
  return null
}
