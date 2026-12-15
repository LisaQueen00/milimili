import { AuthGate } from './features/auth/AuthGate'
import MilimiliApp from './app/MilimiliApp'

export default function App() {
  return (
    <AuthGate>
      {(user, onLogout) => (
        <MilimiliApp user={user} onLogout={onLogout} />
      )}
    </AuthGate>
  )
}