# Testes automatizados

Testes de **integração**: arrancam a API real (em memória, sem abrir portas) e falam com uma base de dados
MySQL **de teste**. Verificam o que importa para o negócio: quem vê o quê, o circuito do dinheiro, os estados
das encomendas e a segurança.

## Como correr

```bash
npm run test:db   # 1.ª vez (e sempre que o schema mudar): cria a base de dados de teste
npm test          # corre tudo (uns 40 s)
npx jest tests/auth.test.ts            # só um ficheiro
npx jest -t "cancelar anula"           # só os testes cujo nome contém este texto
```

Se `npm run test:db` disser que a tua conta não tem permissões, ele imprime os dois comandos exatos para correr
no MySQL Workbench (CREATE DATABASE + GRANT para a tua conta).

## Salvaguardas (os testes APAGAM dados)

- A base de dados de teste tem sempre o nome da real **+ `_test`** (food_b2b_platform → food_b2b_platform_test).
  Nunca é a tua base de dados real.
- Antes de apagar o que quer que seja, os testes confirmam que estão ligados a uma base terminada em `_test` e
  **recusam-se a correr** se não for o caso.
- Os ficheiros enviados nos testes vão para uma pasta temporária, nunca para `uploads/`.
- Os limitadores de pedidos estão desligados em testes (só com `NODE_ENV=test`). O teste de força bruta liga-os
  de propósito para provar que a proteção funciona.

## Quando mudares o schema

`tests/db/schema.sql` é uma cópia do `schema.sql` do projeto. Se acrescentares uma migration, atualiza esta cópia
e volta a correr `npm run test:db`.

## Como acrescentar um teste

Cada ficheiro começa com `resetDb()` + `seedWorld()` (1 admin, 1 operador, 1 fornecedor com morada e preço, 1
transportadora, 1 cliente com morada e 1 produto). Os ajudantes estão em `tests/helpers/`:
`placeOrder`, `submitPayment`, `approvedOrder` (encomenda até à aprovação), `cancelOrder`, etc.
Para confirmar o estado REAL gravado (e não o que a API diz) usa `sql('SELECT ...')`.

## Os testes só valem se falharem quando devem

Um bom teste falha quando o código está errado. Para o confirmar, estraga de propósito uma regra (por exemplo,
tira o `if (pendingPayments.length) ...` do cancelamento) e vê se o teste correspondente fica vermelho. Foi assim
que esta suite foi validada.
