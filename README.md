# MinhaFatura — versão desktop local

Aplicativo Electron para administrar faturas no próprio computador. PDFs e banco SQLite ficam no diretório de dados do usuário do sistema operacional. Nenhum dado é enviado a serviços externos pelo aplicativo.

## Estrutura

- `src/main.js`: processo principal, login, cadastros e operações da fatura.
- `src/db.js` e `src/schema.sql`: persistência SQLite e estrutura do banco.
- `src/pdf.js`: leitura local de PDFs com texto selecionável.
- `src/nubank.js`: leitura das colunas e do resumo financeiro do formato Nubank validado.
- `src/lifecycle.js`: referências financeiras, validações de fechamento e histórico.
- `src/memory.js` e `src/companies.js`: sugestões de divisão e identificação de empresas.
- `src/reports.js` e `src/exports.js`: resumo da conferência e geração local dos arquivos Excel e CSV.
- `src/preload.js`: API limitada entre interface e processo principal.
- `src/ui/`: interface HTML, CSS e JavaScript.

## Executar para desenvolvimento

Instale Node.js 20 ou superior, rode `npm install` na pasta do projeto e depois `npm start`. Na primeira abertura, crie o usuário inicial. Cadastre pessoas, depois cartões, e importe uma fatura em PDF.

## Instalar no Windows

Baixe o instalador Windows x64 nos [lançamentos do MinhaFatura](https://github.com/alceuneves/MinhaFatura/releases/latest) e siga o assistente. O instalador inclui o runtime e funciona sem internet. Para compilar localmente, execute `npm run dist:win` em um Windows x64 com as dependências de desenvolvimento instaladas. O resultado fica em `dist/`.

### Atualizações automáticas

A partir da versão 0.1.5, o MinhaFatura consulta o GitHub ao abrir e a cada quatro horas enquanto estiver aberto. Com internet, ele baixa novas versões estáveis e instala a atualização na próxima saída normal. Quem usa uma versão anterior deve instalar a 0.1.5 ou mais recente manualmente uma vez.

Para lançar uma versão futura, atualize a versão do pacote e gere os arquivos com `npm run dist:win`. Crie um lançamento estável no GitHub com a tag `v` seguida da versão, como `v0.1.6`. Publique o `.exe`, o `.exe.blockmap` e o `latest.yml` gerados juntos. O atualizador valida o SHA-512 do instalador contra o manifesto publicado. Os instaladores atuais são distribuídos sem certificado Authenticode.

## Dados e cópias de segurança

O banco `minhafatura.sqlite` e a pasta `pdfs` ficam em `%APPDATA%/minha-fatura` no Windows (ou no diretório `userData` do Electron em outros sistemas). Faça cópia dessa pasta com o aplicativo fechado. A senha inicial é armazenada por `scrypt` com salt aleatório.

### Backup e restauração no Google Drive

O MinhaFatura mantém o banco de trabalho local. Em **Backup no Drive**, você pode enviar uma cópia criptografada do banco com os PDFs, escolher onde guardá-la e restaurá-la em outro computador. Cada envio cria um arquivo `.mfb` separado. Use a senha escolhida para o backup ao restaurar e entre com o login local incluído na cópia.

#### Configurar o Google uma vez

1. No [Google Cloud Console](https://console.cloud.google.com/), crie ou selecione um projeto. Ative [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com) e [Google Picker API](https://console.cloud.google.com/apis/library/picker.googleapis.com) no projeto.
2. Na [Plataforma de autenticação do Google](https://console.cloud.google.com/auth/overview), configure a tela de consentimento para o aplicativo. Se usar o modo **Teste**, adicione sua conta em **Público → Usuários de teste**. Nesse modo, a autorização pode expirar após sete dias e o botão **Conectar conta Google** a renova.
3. Em [Clientes](https://console.cloud.google.com/auth/clients), crie um cliente OAuth do tipo **Aplicativo para computador** e baixe o JSON. Guarde o original para os outros PCs. O instalador usa as credenciais fornecidas por você nessa etapa.
4. No MinhaFatura, abra **Backup no Drive**, clique em **Importar JSON do cliente OAuth** e depois em **Conectar conta Google**. Autorize no navegador. Use **Escolher pasta no Drive** e selecione uma pasta existente. O seletor oficial do Google limita o acesso ao que for autorizado.

#### Salvar e restaurar

1. No PC de origem, clique em **Salvar backup no Drive**, escolha uma senha de pelo menos 12 caracteres e aguarde a confirmação. O limite é de 2 GB para a cópia, 128 MB para o banco e 25 MB por PDF. A senha protege o conteúdo com AES-256-GCM e é necessária para abrir aquela cópia.
2. No primeiro acesso de outro PC, clique em **Restaurar backup do Google Drive**. Se o PC já usa o MinhaFatura, entre no aplicativo e abra **Backup no Drive**.
3. Importe o mesmo JSON e conecte sua conta Google. Escolha a mesma pasta, selecione a cópia e clique em **Restaurar**. Em pastas compartilhadas, também é possível usar **Selecionar arquivo no Google Drive** para autorizar o acesso a um backup específico compartilhado com a conta conectada.
4. Digite a senha da cópia e confirme. A restauração valida a integridade do banco e dos PDFs antes de aplicar os dados. Quando já existe um banco local, o aplicativo guarda o banco anterior em `%APPDATA%\minha-fatura\recuperacao` e preserva os PDFs locais correspondentes. Para recuperar esse banco manualmente, com o app fechado, guarde o `minhafatura.sqlite` atual e copie o arquivo de recuperação escolhido para `minhafatura.sqlite`, deixando a pasta `pdfs` no lugar.

As cópias representam o estado inteiro de um PC e a restauração substitui o estado local. Para alternar entre computadores, salve a cópia mais recente antes de mudar de máquina. **Desvincular neste PC** remove a sessão Google local e preserva os arquivos no Drive. O envio e a restauração ocorrem quando você inicia cada operação.

### Usar uma cópia em outro Windows

1. Feche o MinhaFatura e copie `minhafatura.sqlite` e a pasta `pdfs` para uma pasta privada no Google Drive para computador ou em outro local de backup. Aguarde o Drive concluir o envio.
2. No outro PC, instale a mesma versão ou uma mais recente. Abra e feche o aplicativo para ele criar `%APPDATA%\minha-fatura`.
3. Com o aplicativo fechado, guarde em outro local qualquer banco e pasta `pdfs` que já existam no PC de destino. Copie o banco e os PDFs do backup para `%APPDATA%\minha-fatura`. Abra o aplicativo e use o login do banco copiado.

Essa transferência copia o estado inteiro de um computador e não mescla alterações. Durante a alternância de PCs, edite em um de cada vez e transporte a cópia mais recente. O aplicativo continua usando o banco local. O Google Drive para computador cuida da sincronização dos arquivos de backup escolhidos por você.

## Escopo desta versão

Esta versão inclui cadastro de pessoas, cartões e empresas, importação com prévia, edição e divisão em centavos, conferência, fechamento, reabertura e memória de decisões. O banco existente recebe as novas tabelas na abertura do aplicativo.

A extração lê PDFs com texto selecionável e inclui suporte ao formato Nubank validado. Nesse formato, o importador identifica datas, parcelas, finais de cartão e valores declarados no resumo. Pagamentos de faturas anteriores ficam separados e as referências extraídas precisam ser confirmadas na conferência. Formatos diferentes podem exigir adaptação. PDFs digitalizados precisam de OCR.

## Conferência e fechamento

1. Abra uma fatura, revise os lançamentos e distribua os valores. Confira o sinal de estornos e créditos.
2. Em **Conferir PDF e valores**, registre o total líquido do período com base no documento e descreva a revisão das páginas. Informe compras e total a pagar se tiver as referências correspondentes. Se informar o total a pagar, preencha também saldo anterior, pagamentos anteriores e ajustes externos. O total genérico salvo na prévia permanece disponível como registro da importação.
3. Quando a fatura estiver sem pendências, clique em **Fechar fatura** e confirme. Para corrigir uma fatura fechada, clique em **Reabrir fatura** e informe o motivo. A mesma fatura mantém todos os ciclos e os totais registrados.

## Memória de Decisões

O aprendizado usa o fechamento vigente de cada fatura. Ao reabrir, aquele fechamento deixa de servir de fonte até o próximo fechamento. A sugestão considera estabelecimento, banco, cartão quando conhecido, tipo de lançamento e padrões anteriores. Em **Ver sugestão**, confira as pessoas e os valores antes de clicar em **Aceitar e aplicar**. Também é possível rejeitar, editar a divisão antes de salvar ou desativar a regra. Consulte as fontes e o histórico no menu **Memória de Decisões**. Para criar uma regra permanente, use **Criar regra** em um lançamento de fatura fechada.

## Empresas

Use **Identificar empresa** na linha do lançamento ou preencha **Nome da empresa para próximas faturas** em **Editar**. Depois de salvar, o nome cadastrado aparece entre parênteses quando a descrição do PDF é reconhecida nas próximas importações. Parcelas com a mesma descrição também podem reaproveitar o nome quando o vínculo é inequívoco. Você pode cadastrar outras variações pelo menu **Empresas**.

Escolha uma categoria ao editar ou identificar uma empresa. Para ampliar a lista, use **Empresas → Categorias de consumo → Cadastrar categoria**. O relatório da fatura usa o cadastro atual e exibe a pizza dos gastos positivos por categoria. Passe o mouse ou navegue com o teclado até uma fatia para ver o valor e o percentual. A legenda mostra o líquido quando houver créditos ou estornos. O resumo do Excel inclui os mesmos totais por categoria.

O nome padrão usa o mês e o cartão identificado. Se não houver um cartão único, o aplicativo usa o banco. Use **Renomear fatura** para escolher outro título. Apague o campo para restaurar o padrão.

## Relatórios e exportações

Abra **Relatório** na lista de faturas ou **Relatório e exportações** dentro de uma fatura. O relatório mostra a situação atual, o valor do período, a conferência com o PDF e o total por pessoa.

- **Excel (.xlsx)** tem as abas **Resumo**, **Lançamentos** e uma aba por pessoa ativa ou com histórico de divisão na fatura. Os valores em reais são células numéricas e representam o estado da fatura no momento da exportação.
- **CSV consolidado** tem uma linha por lançamento, com o valor considerado, o total distribuído e colunas de participação. As exclusões são identificadas e não entram nas somas.
- **CSV individual** tem os lançamentos ativos atribuídos à pessoa selecionada e o valor de cada participação.

Os CSVs usam ponto e vírgula, vírgula decimal e UTF-8 com BOM. O aplicativo pede o local de salvamento e gera os arquivos no computador. Execute os testes do fluxo com `npm test`.

Em **Divisão por pessoa**, clique em um nome para filtrar a lista abaixo. Ela mostra o valor de cada participação e o total da lista. Clique em **Copiar imagem** para colar a lista em outro aplicativo ou em **Salvar imagem PNG** para escolher onde gravá-la. A imagem acompanha a busca que estiver aplicada.

A imagem de uma pessoa inclui sua pizza 3D e os valores por categoria acima dos lançamentos. O gráfico e a lista usam as mesmas participações e filtros.

Use os mesmos botões em **Consumo por categoria** para exportar a pizza 3D, a legenda com os percentuais e os totais em reais. O PNG respeita a pessoa e a busca selecionadas e indica o total líquido quando houver créditos ou estornos.

Os cartões ao lado da pizza mostram os valores e os percentuais de cada categoria na visão atual. Clique na sigla para atualizar a pizza e os lançamentos com a parte da pessoa. Use **Total** para voltar à visão geral ou **Comparar pessoas** para mostrar as participações abaixo de cada categoria. O relatório usa uma sigla curta do campo **Identificação** em **Pessoas** ou gera iniciais quando o campo não contém uma sigla.

Na fatura e no relatório, cada pendência da conferência tem uma ação que abre o campo ou lançamento correspondente.

## Interface

O painel inicial mostra o último total informado e um gráfico dos quatro registros recentes que têm esse valor. Na fatura e no relatório, o gráfico de divisão por pessoa usa as participações líquidas dos lançamentos ativos. Os botões de ajuda abrem balões com as definições dos indicadores. As animações respeitam a preferência de movimento reduzido do sistema.

O seletor **Tema** oferece **Claro**, **Escuro** e **Seguir o sistema**. A preferência fica salva no perfil local. A marca se adapta automaticamente ao tema ativo.

Os arquivos em `preview/` mostram a marca e a interface com dados fictícios.
