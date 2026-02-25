import { SecretClient } from "@azure/keyvault-secrets";
import { DefaultAzureCredential } from "@azure/identity";

// ─── Secrets Vault ──────────────────────────────────────
// Manages retrieval of sensitive credentials.
// For Azure Container Apps (ACA), the platform injects secrets securely as 
// environment variables at runtime. If the app is run locally or elsewhere, 
// this falls back to querying Azure Key Vault directly using DefaultAzureCredential.

let vaultClient: SecretClient | null = null;
const vaultUrl = process.env.AZURE_KEYVAULT_URL;

if (vaultUrl) {
    try {
        const credential = new DefaultAzureCredential();
        vaultClient = new SecretClient(vaultUrl, credential);
        console.log(`  🔐 Azure Key Vault connected (${vaultUrl})`);
    } catch (err) {
        console.error("  ⚠️ Failed to connect to Azure Key Vault:", err);
    }
}

/**
 * Retrieves a secret securely.
 * 
 * Precedence:
 * 1. Process environment (ACA secrets binding injects here)
 * 2. Azure Key Vault (If configured and not in env)
 *
 * @param key The name of the secret (e.g., 'SUPABASE_ANON_KEY')
 * @returns The secret value, or undefined if not found
 */
export async function getSecret(key: string): Promise<string | undefined> {
    // 1. Check ACA bound environment variables (fastest & safest in ACA)
    if (process.env[key] !== undefined) {
        return process.env[key];
    }

    // 2. Fetch from Azure Key Vault directly
    if (vaultClient) {
        try {
            // Azure Key Vault secret names cannot contain underscores.
            // Convert ENV_VAR_NAME to env-var-name
            const vaultSecretName = key.replace(/_/g, "-").toLowerCase();
            const secret = await vaultClient.getSecret(vaultSecretName);
            return secret.value;
        } catch (err) {
            console.error(`  ⚠️ Vault: Could not fetch secret ${key} from Azure:`, err);
            return undefined;
        }
    }

    return undefined;
}

/**
 * Returns true if the vault or environment has the required secret.
 */
export async function hasSecret(key: string): Promise<boolean> {
    const val = await getSecret(key);
    return val !== undefined && val.trim() !== "";
}
