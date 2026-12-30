'use client'
import { assertPqSigner, connectPqSigner, VaultError, type WalletProvider } from '@pq-vault/signing'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { sepolia } from 'viem/chains'
import { useConnection, useDisconnect, useSwitchChain } from 'wagmi'
import { useSession } from '@/lib/session.tsx'
import { FLASK_ID, useFlaskConnector } from '../vault/use-vaults.ts'

async function hasPqSigner(provider: WalletProvider): Promise<boolean> {
  try {
    await assertPqSigner(provider)
    return true
  } catch (error) {
    if (error instanceof VaultError && error.code === 'SNAP_MISSING') return false
    throw error
  }
}

/**
 * Everything between an installed MetaMask Flask and a wallet that is ready: the connection, the network and PQ Signer.
 * One click runs what is missing, and MetaMask asks for each part. After a refusal, the next click goes on from there.
 * Before the first click it only looks what is there already, which MetaMask answers without a window.
 */
export function useSetup() {
  const { connect, isSettled } = useSession()
  const flask = useFlaskConnector()
  const { status, connector, chainId } = useConnection()
  const { mutateAsync: disconnect } = useDisconnect()
  const { mutateAsync: switchChain } = useSwitchChain()
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState('')
  const queryKey = ['signer', flask?.uid]
  const getProvider = async () => (await flask?.getProvider()) as WalletProvider
  const signer = useQuery({
    queryKey,
    queryFn: async () => hasPqSigner(await getProvider()),
    enabled: flask !== undefined,
  })
  const isConnected = status === 'connected' && connector?.id === FLASK_ID

  const setup = useMutation({
    mutationFn: async () => {
      if (!flask) return
      let chain = chainId
      if (!isConnected) {
        // Regular MetaMask can't run PQ Signer, so Flask takes its place.
        if (status === 'connected') await disconnect({})
        setAsking('Connect in MetaMask…')
        chain = (await connect.mutateAsync({ connector: flask })).chainId
      }
      if (chain !== sepolia.id) {
        setAsking('Switch to Sepolia in MetaMask…')
        await switchChain({ chainId: sepolia.id, connector: flask })
      }
      const provider = await getProvider()
      if (!(await hasPqSigner(provider))) {
        setAsking('Add PQ Signer in MetaMask…')
        await connectPqSigner(provider)
      }
      queryClient.setQueryData(queryKey, true)
      await queryClient.invalidateQueries({ queryKey: ['v3'] })
    },
  })
  return {
    /** Whether it is known what is there already. */
    isKnown: isSettled && !(flask && signer.isPending),
    isInstalled: flask !== undefined,
    isReady: isConnected && chainId === sepolia.id && signer.data === true,
    run: () => setup.mutate(),
    /** What MetaMask is asking for now. */
    asking: setup.isPending && (asking || 'Waiting for MetaMask…'),
    error: setup.error,
  }
}
