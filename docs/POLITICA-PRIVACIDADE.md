# Política de Privacidade — rascunho

Fonte da verdade do texto de `public/privacidade.html`, que **ainda não existe**.

**Não publique este texto sem preencher os campos `[[PREENCHER]]`.** Cada um
deles é decisão da Câmara, não do sistema. Uma política publicada com lacuna
inventada é pior que política nenhuma: vira declaração pública falsa do
controlador.

Revisão jurídica recomendada antes da publicação. O texto abaixo foi escrito a
partir do que o código faz de verdade (ver `docs/AUDITORIA-LGPD.md`), não de
modelo genérico — mas quem responde pela Câmara perante a ANPD é a Câmara.

---

## Política de Privacidade — Agendamento da Carteira de Identidade Nacional

**Câmara Municipal de Itanhandu/MG**
Última atualização: [[PREENCHER: data da publicação]]

### Em resumo

- Pedimos cinco informações: nome, CPF, data de nascimento, telefone e, se você
  quiser, e-mail.
- Usamos essas informações **apenas** para reservar e organizar o seu atendimento
  de emissão da CIN.
- **Apagamos os seus dados 6 meses depois do atendimento**, automaticamente.
- Não vendemos, não cedemos e não usamos os seus dados para publicidade.
- Você pode consultar, corrigir ou apagar o seu agendamento a qualquer momento.
- Pelo WhatsApp, mandamos a confirmação do agendamento, um lembrete no dia do atendimento e
  o aviso se ele for cancelado e, depois do atendimento, um convite para avaliá-lo. Para parar, é só responder **SAIR**.

O texto completo abaixo detalha cada um desses pontos.

### 1. Quem trata os seus dados

A Câmara Municipal de Itanhandu é a **controladora** dos dados pessoais coletados
neste sistema.

- Endereço: [[PREENCHER: endereço completo da Câmara]]
- Telefone: [[PREENCHER]]
- E-mail institucional: [[PREENCHER]]

**Encarregado pelo Tratamento de Dados Pessoais (art. 41 da LGPD):**

- Nome: [[PREENCHER: nome do encarregado designado]]
- Contato: [[PREENCHER: e-mail ou telefone para assuntos de proteção de dados]]

### 2. Por que tratamos os seus dados, e com que fundamento legal

Tratamos os seus dados para **agendar e organizar o atendimento de emissão da
Carteira de Identidade Nacional**, serviço prestado pela Câmara Municipal de
Itanhandu à população.

O fundamento legal é o **tratamento necessário à execução de política pública por
órgão do Poder Público**, previsto no art. 7º, inciso III, e no art. 23 da Lei
13.709/2018 (LGPD).

Isso significa que **não pedimos o seu consentimento** para tratar esses dados: o
tratamento decorre da própria prestação do serviço público. Em contrapartida, ele
fica limitado a essa finalidade — não podemos usar os seus dados para outra coisa
sem informar você.

### 3. Quais dados coletamos

Ao agendar, você informa:

| Dado | Para quê | Obrigatório |
|---|---|---|
| Nome completo | identificar você no atendimento | sim |
| CPF | localizar o seu agendamento e evitar duplicidade | sim |
| Data de nascimento | confirmar sua identidade na consulta e no cancelamento | sim |
| Telefone / WhatsApp | entrar em contato se houver mudança no atendimento e mandar os avisos do agendamento pelo WhatsApp (item 5-A) | sim |
| E-mail | enviar o comprovante, se você quiser | **não** |

O seu próprio aparelho guarda só o dia e a hora do horário marcado, para lembrar
você depois. O sistema também gera um **protocolo** interno, usado pela recepção.

Para controlar o uso abusivo do sistema, registramos uma **marca embaralhada** do
seu endereço de internet. O endereço em si não é guardado: ele é transformado por
um cálculo que não permite voltar ao número original.

[[PREENCHER — só mantenha este parágrafo se o Analytics continuar ativo:]]
Utilizamos ferramenta de medição de audiência (Google Analytics) para saber
quantas pessoas acessam o sistema e quais páginas são mais usadas. Essa ferramenta
grava um identificador no seu navegador e processa esses dados fora do Brasil.
Ela não recebe seu nome, CPF, telefone nem e-mail.

### 4. Por quanto tempo guardamos

**Seis meses após a data do atendimento.** Passado esse prazo, um processo
automático apaga o seu CPF, telefone, e-mail e data de nascimento, e substitui o
seu nome por "ANONIMIZADO". O que resta não permite identificar você, e serve
apenas para a Câmara saber quantos atendimentos realizou.

Se você faltar ao atendimento sem cancelar, o seu CPF fica registrado por até 6
meses para o controle de novo agendamento. Esse registro guarda apenas o número do
CPF e a data-limite do bloqueio.

Os registros de acesso dos operadores do sistema são mantidos por
[[PREENCHER: prazo de guarda dos logs administrativos]] para fins de fiscalização
interna.

### 5. Com quem compartilhamos

- **Ninguém, para fins comerciais.** Seus dados não são vendidos, cedidos nem
  usados para publicidade.
- **Google (Firebase).** O sistema funciona sobre a infraestrutura de nuvem do
  Google, que atua como operadora. Os dados do agendamento ficam armazenados em
  servidores localizados em São Paulo, no Brasil.
- **Meta (WhatsApp).** Os avisos do agendamento (item 5-A) passam pelo WhatsApp.
- **Órgãos públicos**, quando houver obrigação legal ou determinação judicial.

### 5-A. Avisos pelo WhatsApp

Usamos o telefone informado para mandar, pelo WhatsApp, só mensagens sobre o
**seu** agendamento:

- a confirmação, logo depois de agendar;
- um lembrete no dia do atendimento, cerca de 6 horas antes;
- o aviso de cancelamento, se você ou a Câmara cancelar;
- depois do atendimento, um convite único para avaliar o atendimento no Google.
  Se o WhatsApp não chegar e você tiver pedido o convite por e-mail, ele vai por
  e-mail.

As mensagens levam o primeiro nome, a data e o horário, o endereço e
a lista de documentos. **Nunca levam CPF nem data de nascimento.** Não mandamos
propaganda nem mensagem de outro assunto.

Para não receber mais, responda **SAIR**. Para voltar a receber, responda
**VOLTAR**.

Os avisos fazem parte do próprio serviço de agendamento e seguem o mesmo
fundamento legal do item 2. O envio passa pelo WhatsApp, serviço da Meta, e por
um servidor contratado para isso [[PREENCHER: quem é o contratado e onde fica o
servidor]]. O sistema guarda, por mensagem, só o tipo do aviso, a data e se ela
foi entregue, sem o telefone e sem o texto, por 6 meses depois do atendimento,
como o agendamento; depois um processo automático apaga.

### 6. Como protegemos

- Todo o acesso ao sistema é criptografado.
- Os dados só podem ser lidos por servidores da Câmara previamente autorizados e
  identificados, e todo acesso administrativo fica registrado.
- O sistema recusa, por padrão, qualquer leitura que não venha de um usuário
  autorizado.
- O seu endereço de internet nunca é armazenado em forma legível.

### 7. Os seus direitos

A LGPD garante a você, a qualquer momento e gratuitamente:

- **confirmar** se tratamos os seus dados e **acessar** esses dados;
- **corrigir** dados incompletos, inexatos ou desatualizados;
- **pedir a eliminação** dos seus dados;
- saber **com quem** compartilhamos os seus dados;
- **peticionar** perante a Autoridade Nacional de Proteção de Dados (ANPD).

**Pelo próprio sistema**, sem falar com ninguém, você já pode consultar o seu
agendamento e cancelá-lo — o cancelamento apaga a sua reserva. Basta informar CPF,
data de nascimento e o código do comprovante.

**Para os demais pedidos**, incluindo correção de nome e eliminação antes do prazo
de 6 meses, procure o Encarregado:
[[PREENCHER: canal oficial — e-mail, telefone ou atendimento presencial]]

Responderemos em até [[PREENCHER: prazo, sugerido 15 dias]].

### 8. Dados de crianças e adolescentes

A CIN é emitida também para crianças, inclusive bebês. Nesses casos, os dados são
informados pelo pai, pela mãe ou pelo responsável legal, que acompanha o
atendimento. Tratamos esses dados no melhor interesse da criança, na forma do
art. 14 da LGPD, e pelo mesmo prazo dos demais.

### 9. Alterações desta política

Podemos atualizar este texto quando o serviço mudar ou quando a legislação exigir.
A data da última atualização fica sempre no topo da página.

### 10. Dúvidas

Sobre o agendamento e o atendimento: [[PREENCHER: canal de atendimento da Câmara]]
Sobre proteção de dados: o Encarregado indicado no item 1.

---

## Notas de implementação

Quando a página for construída:

- Arquivo `public/privacidade.html`, mesmo padrão de `duvidas.html`: cabeçalho
  azul do site, CSS embutido, caminho de volta ao agendamento.
- Entra como **sétimo bloco da grade de serviços** — "Privacidade e LGPD" — e
  como linha no rodapé, ao lado do Instagram.
- O checkbox `aceite-lgpd` em `public/index.html:389` muda de texto: deixa de
  dizer "declaro que concordo com a coleta" e passa a "declaro estar ciente de
  como meus dados serão tratados", com link para esta página. O motivo está na
  seção 2 da `docs/AUDITORIA-LGPD.md` — consentimento é base legal errada aqui, e
  declarar base errada cria obrigação que a lei não impõe à Câmara.
- Uma linha curta acima dos campos do formulário, com link: "Seus dados são
  usados apenas para o agendamento e apagados após 6 meses."
- **PENDÊNCIA de redação e revisão jurídica:** informar que, antes da escolha do
  horário, nome, CPF, nascimento, telefone e e-mail ficam temporariamente no
  `sessionStorage` da própria aba (`cin_dados_agendamento`) para preservar o
  preenchimento durante a sessão. Definir o texto final da política e a forma de
  explicar a duração desse armazenamento antes de publicar; esta nota não é
  texto de política aprovado.
- **Avisos pelo WhatsApp (15/11/2026):** a caixa do WhatsApp no formulário é
  obrigatória (decisão do responsável). Como a base é a execução de política
  pública, e não o consentimento (item 2), o texto da caixa deve dizer que a
  pessoa **está ciente** de que vai receber os avisos, e não que "concorda". O
  item 5-A precisa dos dados do servidor: `whatsapp_envios` é apagada 6 meses depois do atendimento pela manutenção
  diária (desde 15/11/2026). Quando o robô
  de IA entrar, acrescentar: o texto das conversas vai à Anthropic, nos EUA
  (transferência internacional), só o texto, sem foto nem áudio.
- `firebase.json` não muda: a página herda os headers de `**` e o `Cache-Control`
  de `**/*.html`.
