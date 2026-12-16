-- Termo e Política de Privacidade, versão 3. Textos aprovados pelo Alex em 01/12/2026.
-- A versão 2 fica guardada, sem mudança; só deixa de ser a atual.
-- Depende da migração "conta nasce com a compra": a política descreve essa liberação.
-- ANTES DE APLICAR: preencha v_vigencia com a data de publicação, a mesma das páginas. Sem ela, a migração para.
-- Tudo ou nada. Pode rodar mais de uma vez: se a versão 3 já existe com este texto e esta data, não muda nada.
DO $migracao$
DECLARE
  v_vigencia date := DATE '2026-12-16';  -- data de publicação, a mesma das páginas
  v_sections jsonb := $termo$[
 {"title":"1. O que é o serviço","body":["Plano individual de treino de hipertrofia de 8 semanas, para academia, montado a partir das suas respostas no aplicativo. Um rascunho é gerado com apoio de inteligência artificial. O profissional revisa e aprova o treino antes de ele aparecer para você, com o nome dele, o registro no CREF e a data da aprovação.","O plano é feito em duas partes, cada uma com validade de até 30 dias: semanas 1 a 4 e semanas 5 a 8. A primeira parte é entregue em até 48 horas depois do questionário completo e da triagem aprovada. O acesso ao aplicativo vale por 60 dias a partir dessa entrega.","Na semana 4, você pede a revisão no aplicativo. Suas cargas já ficam registradas; no pedido, você escreve as repetições e o que sentiu. O profissional ajusta e libera as semanas 5 a 8 em até 48 horas depois do pedido. Sem essa revisão, as semanas 5 a 8 não abrem.","Está incluída 1 troca de exercício por e-mail em até 14 dias. Não estão incluídos acompanhamento semanal, avaliação física presencial, plano alimentar nem atendimento por WhatsApp."]},
 {"title":"2. Como é o atendimento a distância","body":["O atendimento é uma teleconsulta individual feita em forma assíncrona: você responde no aplicativo e o profissional analisa depois, sem encontro ao vivo. O profissional não vê você treinar. A técnica depende da sua execução e das orientações escritas.","Suas respostas precisam ser verdadeiras e completas. Responda em um lugar com privacidade. Você precisa de internet e de um celular ou computador para usar o aplicativo; o profissional responde por manter o atendimento disponível do lado dele.","Se tiver dúvida sobre um exercício, escreva para o e-mail de contato antes de fazer. Pare o exercício e procure atendimento médico se sentir dor no peito, falta de ar fora do normal, tontura ou dor que piora durante o movimento."]},
 {"title":"3. Suas escolhas","body":["Você pode recusar o atendimento a distância e pode interrompê-lo a qualquer momento. O profissional também pode interromper, recomendar atendimento presencial ou pedir atestado médico quando a sua segurança exigir. O atendimento presencial não faz parte deste serviço. Se houver interrupção, as condições são combinadas por e-mail, sem tirar os seus direitos de consumidora ou consumidor.","Você pode pedir esclarecimentos antes ou depois de aceitar este termo e pode baixar uma cópia do seu registro no próprio aplicativo."]},
 {"title":"4. Triagem de saúde","body":["Se a triagem indicar a necessidade de liberação médica, o treino não é montado até o profissional receber e analisar essa liberação, enviada por e-mail. Você pode esperar a liberação ou pedir o reembolso integral."]},
 {"title":"5. Sigilo: nada de gravação","body":["O atendimento envolve dados pessoais e de saúde. Por isso, você e o profissional não podem gravar, fotografar, capturar a tela nem compartilhar o conteúdo que mostre esses dados. Isso não impede você de baixar e guardar a cópia do seu próprio registro. Qualquer gravação sem dados pessoais ou de saúde precisa ser combinada por escrito antes."]},
 {"title":"6. Sem promessa de resultado","body":["O resultado depende da sua frequência, alimentação, sono e saúde. O profissional não garante mudança de peso, de medidas ou ausência de dor."]},
 {"title":"7. Registro do atendimento","body":["Ficam registrados o seu aceite, com versão, data e hora; as respostas do questionário e da triagem; o objetivo; a forma de atendimento; as cargas anotadas; e cada treino aprovado, com nome, CREF, data e validade. O registro é guardado em ambiente com acesso restrito, pelo prazo da Política de Privacidade."]},
 {"title":"8. Preço e arrependimento","body":["O preço e a forma de pagamento são os que você viu na página de compra. A compra é única, sem mensalidade. No cartão, as opções de parcelamento e o acréscimo aparecem na página de compra. Você pode desistir em até 7 dias após a compra e receber o valor integral (art. 49 do Código de Defesa do Consumidor), pelo e-mail de contato."]},
 {"title":"9. Dados pessoais","body":["Os dados são tratados como descrito na Política de Privacidade. O uso dos dados de saúde tem uma autorização separada, que você pode retirar a qualquer momento no aplicativo ou por e-mail. Sem essa autorização, não é possível montar nem ajustar o treino."]},
 {"title":"Profissional responsável","body":["Alex Fonseca Chaves Griebeler, treinador, CREF 009091-G/DF, CPF 086.420.837-51. Contato: alex@fabrikbrasil.com e WhatsApp (61) 99974-3974."]}
]$termo$::jsonb;
  v_privacy jsonb := $priv$[
 {"title":"Quem cuida dos seus dados","body":["Alex Fonseca Chaves Griebeler, CREF 009091-G/DF, CPF 086.420.837-51. Contato: alex@fabrikbrasil.com e WhatsApp (61) 99974-3974."]},
 {"title":"Que dados coletamos","body":["Dados da compra: o e-mail, o telefone e o número do pedido, que recebemos da Kiwify. Dados para anúncios: dados relacionados ao acesso à página de pagamento e à compra, que a Kiwify pode enviar à Meta. Dados da conta: nome, e-mail e, se você escolher, foto. Dados do treino: sexo, data de nascimento, idade, altura, peso, objetivo, rotina, experiência, preferências, treinos feitos, cargas, esforço e observações.","Dados de saúde: respostas da triagem, dores, lesões, o que você escrever sobre a sua saúde, sono, estresse e a decisão sobre a liberação médica. A LGPD trata dados de saúde como sensíveis (art. 5º, II)."]},
 {"title":"Para que usamos","body":["Para criar a sua conta e liberar a compra, usamos o e-mail e o número do pedido. Usamos o telefone para te mandar o link do primeiro acesso pelo WhatsApp. Também usamos os dados da compra para responder a dúvidas, trocas e reembolsos e cumprir obrigações fiscais. Usamos os outros dados para montar, revisar e ajustar o seu treino, manter o registro do atendimento e responder a dúvidas, trocas e reembolsos. Usamos os dados de saúde com a sua autorização específica (art. 11, I, da LGPD). A Kiwify pode enviar à Meta dados relacionados ao acesso à página de pagamento e à compra, para medir e melhorar anúncios. Não usamos as suas respostas no aplicativo nem os seus dados de saúde para propaganda. Não vendemos seus dados e não publicamos nada sobre você."]},
 {"title":"Com quem compartilhamos","body":["Kiwify, para o pagamento. Meta, para medir e melhorar anúncios: quando você abre a página de pagamento e quando a compra é aprovada, a Kiwify pode enviar à Meta dados relacionados a esse acesso e à compra. Eles podem incluir informações que identificam você. Lovable Cloud, onde o aplicativo e os dados ficam guardados. Google, se você escolher entrar com a conta Google. WhatsApp, para te mandar o link do primeiro acesso. Serviço de e-mail, para mandar o link da senha e quando você escreve para nós.","Para gerar o rascunho, o Lovable AI Gateway repassa o pedido a modelos da OpenAI, do Google ou da Anthropic, que podem processar os dados fora do Brasil. Enviamos sexo, idade, altura, peso, objetivo, rotina, experiência, preferências de treino e de aparelhos, sono, estresse, dores, lesões e o texto que você escrever sobre a sua saúde. Em contas criadas antes desta versão, também pode ir um resumo dos treinos já feitos, com frequência, esforço e cargas. Não enviamos os campos de nome e e-mail nem as respostas da triagem. Não escreva nomes, documentos ou contatos no campo de saúde. Essas medidas reduzem, mas não eliminam, a chance de você ser identificada ou identificado."]},
 {"title":"Por quanto tempo guardamos","body":["O registro do atendimento (aceite, triagem, liberação médica e treinos aprovados) fica guardado por até 12 meses após a entrega e depois é apagado. Os dados da compra ficam pelo prazo exigido pela lei fiscal. Se você pedir a exclusão, apagamos a conta e os dados de uso; o registro do atendimento e os dados da compra ficam só pelos prazos acima e pelos motivos que a lei permite."]},
 {"title":"Seus direitos","body":["Em Configurações, você pode baixar uma cópia dos dados, pedir a exclusão e retirar a autorização de uso dos dados de saúde. Também pode pedir acesso, correção ou informações pelo e-mail de contato. Respondemos em até 15 dias. Se retirar a autorização, não conseguimos montar nem ajustar o treino."]},
 {"title":"Segurança","body":["O acesso do profissional é feito com conta própria. O rascunho não aparece para você antes da aprovação. Cada pessoa só acessa os próprios dados. Não envie dados de saúde por WhatsApp. A liberação médica deve ser enviada só por e-mail."]}
]$priv$::jsonb;
  v_hash text := encode(sha256(convert_to(v_sections::text || v_privacy::text, 'UTF8')), 'hex');
BEGIN
  IF v_vigencia IS NULL THEN
    RAISE EXCEPTION 'Defina a data de publicação em v_vigencia, a mesma das páginas.';
  END IF;
  IF to_regprocedure('public.release_program_access(uuid,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Aplique antes a migração "conta nasce com a compra".';
  END IF;
  -- ninguém compra nem aceita enquanto a versão muda
  LOCK TABLE public.program_access, public.service_consents, public.service_terms IN SHARE ROW EXCLUSIVE MODE;

  IF EXISTS (SELECT 1 FROM public.service_terms WHERE version = '3') THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.service_terms
      WHERE version = '3' AND sections = v_sections AND privacy_sections = v_privacy AND content_hash = v_hash
        AND effective_at = v_vigencia
    ) THEN
      RAISE EXCEPTION 'Já existe uma versão 3 com texto ou data diferente. Pare e analise.';
    END IF;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM public.program_access) OR EXISTS (SELECT 1 FROM public.service_consents) THEN
    RAISE EXCEPTION 'Já existe compra ou aceite. Pare e analise antes de trocar o termo.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.service_terms WHERE version = '2' AND is_current) THEN
    RAISE EXCEPTION 'A versão atual não é a 2. Pare e analise.';
  END IF;

  UPDATE public.service_terms SET is_current = false WHERE version = '2';
  INSERT INTO public.service_terms(version, sections, privacy_sections, content_hash, effective_at, is_current)
  VALUES ('3', v_sections, v_privacy, v_hash, v_vigencia, true);
END;
$migracao$;
