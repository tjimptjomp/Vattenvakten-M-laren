# Vattenvakt för iPhone som webbapp

Webbappen hämtar vattenstånd från SMHI:s station Mälaren (20389). Serien ger normalt ett värde per dygn, i cm i RH 2000. GitHub-installationen beskrivs längst ned.
En Cloudflare Worker kontrollerar stationen en gång per minut och lagrar
referens, larmgräns, mätvärden och en Web Push-prenumeration för den här
installationen. En ny avvikelse utlöser ett larm när den är större än gränsen.
Nollställningen sparar den senaste visade nivån och aktiverar larmet på nytt.

## Bygg och kör lokalt

```sh
pnpm install --frozen-lockfile
node scripts/prepare-local.mjs
pnpm run build
pnpm dev
```

`.dev.vars` innehåller lokala testnycklar och åtkomstkod. Den ska förbli lokal.

## Installera på iPhone

Driftsätt först Worker-paketet i ett inloggat Cloudflare-konto och konfigurera
miljövariablerna `ACCESS_CODE`, `VAPID_PUBLIC_KEY` och `VAPID_PRIVATE_KEY`.
Använd samma nyckelpar för kommande versioner så att prenumerationen fortsätter
fungera. Håll åtkomstkoden och den privata nyckeln i Workerns hemligheter.

Öppna webbappens HTTPS-adress i Safari. Välj **Dela → Lägg till på
hemskärmen**, öppna den nya ikonen och ange åtkomstkoden. Välj **Aktivera
notiser** och använd **Skicka testnotis** för att verifiera leveransen. Nollställ i webbappen för att starta bevakningen.

Webbläsarversionen använder en prenumeration åt gången. Om en ny enhet
aktiverar notiser tar den över leveransen.

## GitHub Pages och femminutersbevakning

Använd den här katalogen som roten i ett eget repo. Workflown
`water-watch.yml` körs var femte minut och kan även köras manuellt.
GitHub kan fördröja schemalagda körningar. Välj GitHub Actions som
publiceringskälla i repots Pages-inställningar.

Skapa två för ändamålet avsedda issues med tomma beskrivningar. Det ena
lagrar inställningar, det andra status och historik. Kopiera
`github-deployment.example.json` till `github-deployment.json`, fyll i
repo, issue-nummer, Pages-webbplatsens origin (utan sökväg) och den publika
VAPID-nyckeln. Spara sedan `WATCH_KEY` och `VAPID_PRIVATE_KEY` som
Actions-hemligheter. Använd en slumpmässig 32-byte AES-nyckel i base64url
och ett P-256-nyckelpar för VAPID. Kör bevakningen manuellt en gång och
publicera Pages.

Öppna Pages-adressen i Safari och lägg till Vattenvakt på hemskärmen.
Öppna ikonen och ange åtkomstkoden (`WATCH_KEY`) och en fine-grained
GitHub-nyckel begränsad till just Vattenvakts repo med **Issues: Read and
write**. Webbappen håller båda nycklarna i minnet under sessionen.
Inställningar, historik och pushprenumeration krypteras innan de sparas i
repots issues. Skicka en testnotis, lås sedan iPhonen. Nästa körning av
bevakningen skickar testnotisen. Nollställ i webbappen när du vill
starta bevakningen från den visade nivån.
