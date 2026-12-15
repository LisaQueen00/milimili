import { socket } from '../../lib/realtime/socket'
import {
    useEffect,
    useState,
    type ReactNode,
} from 'react'
import {
    getCurrentUser,
    logout,
    type AuthUser,
} from '../../lib/api/auth'
import { ApiError } from '../../lib/api/client'
import { LoginPage } from './LoginPage'
import { Button } from '../../components/ui'
import { readTheme } from '../../styles/themes'

type AuthState =
    | { status: 'loading' }
    | { status: 'anonymous' }
    | { status: 'authenticated'; user: AuthUser }
    | { status: 'error' }

interface AuthGateProps {
    children: (
        user: AuthUser,
        onLogout: () => Promise<void>,
    ) => ReactNode
}

export function AuthGate({ children }: AuthGateProps) {
    const [state, setState] = useState<AuthState>({
        status: 'loading',
    })
    const [revision, setRevision] = useState(0)

    useEffect(() => {
        let cancelled = false

        getCurrentUser()
            .then((user) => {
                if (!cancelled) {
                    setState({ status: 'authenticated', user })
                }
            })
            .catch((err: unknown) => {
                if (cancelled) return

                if (err instanceof ApiError && err.status === 401) {
                    setState({ status: 'anonymous' })
                } else {
                    setState({ status: 'error' })
                }
            })

        return () => {
            cancelled = true
        }
    }, [revision])

    const authenticated = state.status === 'authenticated'

    useEffect(() => {
        if (!authenticated) return

        let cancelled = false

        function onSessionRevoked() {
            socket.disconnect()
            setState({ status: 'anonymous' })
        }

        async function verifySession() {
            try {
                await getCurrentUser()
            } catch (err: unknown) {
                if (cancelled) return

                if (err instanceof ApiError && err.status === 401) {
                    onSessionRevoked()
                }
            }
        }

        function onVisibilityChange() {
            if (document.visibilityState === 'visible') {
                void verifySession()
            }
        }

        socket.on('session:revoked', onSessionRevoked)
        socket.on('connect_error', verifySession)
        socket.on('disconnect', verifySession)

        window.addEventListener('focus', verifySession)
        document.addEventListener(
            'visibilitychange',
            onVisibilityChange,
        )

        return () => {
            cancelled = true

            socket.off('session:revoked', onSessionRevoked)
            socket.off('connect_error', verifySession)
            socket.off('disconnect', verifySession)

            window.removeEventListener('focus', verifySession)
            document.removeEventListener(
                'visibilitychange',
                onVisibilityChange,
            )
        }
    }, [authenticated])

    async function handleLogout() {
        await logout()
        setState({ status: 'anonymous' })
    }

    if (state.status === 'authenticated') {
        return <>{children(state.user, handleLogout)}</>
    }
    return (
        <div data-theme={readTheme()}>
            {state.status === 'anonymous' ? (
                <LoginPage
                    onSuccess={(user) =>
                        setState({ status: 'authenticated', user })
                    }
                />
            ) : (
                <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background text-on-surface">
                    {state.status === 'loading' ? (
                        <p>正在连接 milimili…</p>
                    ) : (
                        <>
                            <p>暂时无法连接服务器</p>
                            <Button
                                onClick={() => {
                                    setState({ status: 'loading' })
                                    setRevision((value) => value + 1)
                                }}
                            >
                                重试
                            </Button>
                        </>
                    )}
                </div>
            )}
        </div>
    )
}