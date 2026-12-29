# Guia da CIN — operação editorial

O diretório `editorial/` transforma Markdown com frontmatter em páginas HTML estáticas. O agendamento continua isolado na home; as páginas do guia não carregam Firebase, App Check, reCAPTCHA, Font Awesome, Google Fonts nem recursos externos.

## Fluxo de publicação

1. Escreva o conteúdo com `status: rascunho`.
2. Envie o texto e os fatos locais para a recepção revisar.
3. Mude para `status: aprovado` somente depois da conferência humana. Preencha `conferido` e `conferido_por`.
4. Rode `npm --prefix editorial run construir`.
5. Rode `npm --prefix editorial test`.
6. Rode `npm --prefix functions test`.
7. Revise o diff, inclusive o HTML gerado em `public/`.

O build público aceita somente conteúdo aprovado. Para revisar rascunhos, use uma saída fora de `public/`:

```powershell
npm --prefix editorial run construir -- --rascunhos --saida C:\caminho\temporario\guia-cin
```

O comando `npm --prefix editorial run verificar` reconstrói tudo em uma pasta temporária e falha quando `public/` não corresponde às fontes editoriais.

## Publicação e janela proibida

A publicação é feita somente com:

```powershell
firebase deploy --only hosting --project agendamento-cin-itanhandu
```

Nunca publique:

- às segundas-feiras entre 06:00 e 10:00;
- entre a execução de `scripts/preaquecer-ligar.ps1` e `scripts/preaquecer-desligar.ps1`.

Não há `predeploy` no `firebase.json`. A saída gerada é versionada para que o deploy de uma correção urgente da home não dependa do motor editorial.

## URLs permanentes

Um slug publicado não muda. Se uma alteração for inevitável, adicione um redirecionamento 301 em `firebase.json` no mesmo commit.

## Links do guia na home

Ficam no fim de `public/index.html`, em `.links-rodape`. `testes/home.test.mjs` confere que os links para `/cin/`, `/cin/documentos/` e `/cin/como-agendar/` estão lá e que as páginas existem.

## A mesma cara em todas as páginas

O topo, a faixa do título e o rodapé saem de `modelos/moldura.mjs`; as cores, as letras e as medidas de `estilo/guia.css` repetem as de `public/index.html`. Duas páginas são escritas à mão e copiam essa moldura: a home (`public/index.html`) e as dúvidas (`public/duvidas.html`). `testes/moldura.test.mjs` compara o rodapé e o topo delas com os das páginas geradas e falha quando uma fica para trás.

- O rodapé repete o endereço e o horário dos fatos de `dados/servico.json`; mudou o fato, mude também a home e as dúvidas.
- `guia.css` tem teto de 15 KB. Toda altura de toque declarada em px tem 44 ou mais; só o que vale para mouse (`pointer: fine`) pode ser menor.
- Endereço de e-mail ganha um ponto de quebra depois do `@` (`quebravel`, em `scripts/util.mjs`), que só vale em tela com menos de 400 px.
- Telefone e CEP ficam inteiros na linha: `quebravel` põe cada um dentro de `<span class="inteiro">`. Nas páginas escritas à mão a marca é posta à mão; `testes/moldura.test.mjs` acusa o número que ficar de fora.
- O ícone de acessibilidade usa a classe `icone-acesso`, não `icone-marca`: um teste da home conta os ícones de marca.

## Pendência da home

A imagem social de 1200 × 630 px foi criada e revisada: `public/assets/cin/guia-social.png`. A fonte vetorial está em `estilo/guia-social.svg`; o asset é versionado e não precisa ser renderizado no deploy.

## Contrato de segurança editorial

- `[A CONFIRMAR: ...]` é permitido em rascunho e bloqueia conteúdo aprovado.
- Fato com `status: a_confirmar` em `dados/servico.json` bloqueia conteúdo aprovado que o declare em `fatos`.
- O HTML é determinístico e usa LF.
- O guia aceita links externos somente para domínios oficiais permitidos, para o Guia do RG (`guiadorg.com.br`, que recebeu os artigos do antigo blog) ou para fontes declaradas no frontmatter. Link para o Guia do RG vai no meio do texto, onde o artigo aprofunda o assunto; nunca em menu, rodapé ou bloco repetido em todas as páginas. Os três cards de notícias que ficavam na home saíram em 23/12/2026, a pedido do responsável.
- A FAQ precisa ter o heading exato `## Perguntas frequentes`, de três a seis perguntas em negrito e terminadas por `?`.

- Frontmatter aceita somente delimitadores `---` sem linguagem e YAML seguro. Não há execução do engine JavaScript.
- `verificar` e build em saída alternativa não escrevem `PENDENCIAS.md`; somente o build público normal o atualiza.
- Preview de rascunhos recebe noindex, robots bloqueado e sitemap sem rascunhos. Nunca copiar a pasta de preview para publicação.
- Institucionais têm slugs limitados a `sobre`, `privacidade` e `acessibilidade`; links de navegação só aparecem se o destino existe.
- A FAQ continua descritiva e visível, mas não se promete resultado enriquecido: o Google descontinuou esse recurso em maio de 2026.

## Blog (retirado)

O blog que funcionava em `/blog/` foi transferido em 12/10/2026 para o portal Guia do RG (`guiadorg.com.br`), com autorização da Câmara. O tipo `artigo` deixou de existir no gerador: o validador recusa `tipo: artigo`. Os endereços antigos redirecionam com 301 pelo `firebase.json`; não crie páginas em `/blog/`, porque o redirecionamento tem prioridade sobre os arquivos.
