// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

/// @notice The post-quantum algorithms that a {PQVaultV2} can use. The order is part of the interface: never change it.
enum Algorithm {
    MLDSA44,
    MLDSA65,
    SLHDSA128S,
    FALCON512
}

/// @notice The fixed sizes of each algorithm, in bytes.
library Algorithms {
    /// @dev The key in the form its on-chain verifier takes, which comes with every operation.
    function keyBytes(Algorithm algorithm) internal pure returns (uint256) {
        if (algorithm == Algorithm.MLDSA44) return 21_216;
        if (algorithm == Algorithm.MLDSA65) return 38_112;
        if (algorithm == Algorithm.SLHDSA128S) return 32;
        return 1024;
    }

    /// @dev The signature in the form its on-chain verifier takes. Falcon's is the decoded form of a 666-byte signature.
    function signatureBytes(Algorithm algorithm) internal pure returns (uint256) {
        if (algorithm == Algorithm.MLDSA44) return 2420;
        if (algorithm == Algorithm.MLDSA65) return 3309;
        if (algorithm == Algorithm.SLHDSA128S) return 7856;
        return 1064;
    }

    /// @dev The public key as the standard (or, for Falcon, the round 3 specification) encodes it.
    function rawKeyBytes(Algorithm algorithm) internal pure returns (uint256) {
        if (algorithm == Algorithm.MLDSA44) return 1312;
        if (algorithm == Algorithm.MLDSA65) return 1952;
        if (algorithm == Algorithm.SLHDSA128S) return 32;
        return 897;
    }
}
