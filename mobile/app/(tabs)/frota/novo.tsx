import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Cabecalho } from '../../../components/Cabecalho';
import { AcessoRestrito } from '../../../components/AcessoRestrito';
import { FaixaOffline } from '../../../components/FaixaOffline';
import { useAuth } from '../../../context/AuthContext';
import { colors } from '../../../constants/theme';
import { lerVeiculosCache, type VeiculoCache } from '../../../lib/veiculosCache';
import { criarRascunhoSaida, listarPendentes } from '../../../lib/filaFrota';
import { avaliarRodizio, lerRegrasRodizioCache, type OpcaoRodizio, type RegrasRodizio } from '../../../lib/rodizio';

const OPCOES_RODIZIO: { opcao: OpcaoRodizio; titulo: string; nota: string }[] = [
  { opcao: 'FORA_HORARIO', titulo: 'Estou ciente', nota: 'Vou circular só fora do horário do rodízio (antes das 7h, entre 10h e 17h ou depois das 20h) ou fora do centro expandido.' },
  { opcao: 'RESPONSABILIDADE', titulo: 'Vou circular no horário proibido e assumo a responsabilidade', nota: 'Uma eventual multa do rodízio fica sob minha responsabilidade.' },
  { opcao: 'AUTORIZADO_GESTOR', titulo: 'Vou circular no horário proibido com autorização de um gestor', nota: 'Informe o nome do gestor que autorizou.' },
];

const COMBUSTIVEL_CHIPS = ['CHEIO', '3/4', '1/2', '1/4', 'RESERVA'];

export default function NovoChecklist() {
  const { session, perfil } = useAuth();
  const [veiculos, setVeiculos] = useState<VeiculoCache[]>([]);
  const [veiculoId, setVeiculoId] = useState<string | null>(null);
  const [kmInicial, setKmInicial] = useState('');
  const [combustivel, setCombustivel] = useState('CHEIO');
  const [destino, setDestino] = useState('');
  const [criando, setCriando] = useState(false);
  const [naFila, setNaFila] = useState(0);
  const [regrasRodizio, setRegrasRodizio] = useState<RegrasRodizio | null>(null);
  const [rodizioOpcao, setRodizioOpcao] = useState<OpcaoRodizio | null>(null);
  const [rodizioGestor, setRodizioGestor] = useState('');

  useEffect(() => {
    lerVeiculosCache().then(setVeiculos);
    listarPendentes().then(p => setNaFila(p.length));
    lerRegrasRodizioCache().then(setRegrasRodizio);
  }, []);

  if (!session) return <AcessoRestrito />;

  const veiculoSelecionado = veiculos.find(v => v.id === veiculoId) || null;
  // Recalcula ao escolher o veículo (hora do aparelho, calendário do cache).
  const avaliacaoRodizio = veiculoSelecionado ? avaliarRodizio(veiculoSelecionado.placa, veiculoSelecionado.tipo, regrasRodizio) : null;
  const rodizio = avaliacaoRodizio?.aplica ? avaliacaoRodizio : null;
  const rodizioPendente = !!rodizio && (!rodizioOpcao || (rodizioOpcao === 'AUTORIZADO_GESTOR' && rodizioGestor.trim().length < 3));
  const podeCriar = !!veiculoSelecionado && !!kmInicial && !criando && !rodizioPendente;

  function selecionarVeiculo(v: VeiculoCache) {
    setVeiculoId(v.id);
    setRodizioOpcao(null);
    setRodizioGestor('');
    if (v.km_atual != null) setKmInicial(String(v.km_atual));
  }

  async function criar() {
    if (!veiculoSelecionado || !podeCriar) return;
    setCriando(true);
    const motoristaNome = perfil?.tipo === 'PORTAL' ? (perfil.funcionarioNome ?? perfil.nome) : (perfil?.nome ?? '');
    // A tela 5 é quem grava de verdade no servidor (evita checklist órfão se
    // o usuário voltar sem terminar de preencher) — aqui só persiste o
    // rascunho local com o que já foi coletado.
    const rascunho = await criarRascunhoSaida({
      motoristaNome,
      veiculoId: veiculoSelecionado.id,
      veiculoLabel: `${veiculoSelecionado.apelido} · ${veiculoSelecionado.placa}`,
      kmInicial: Number(kmInicial),
      combustivelSaida: combustivel,
      destino,
      rodizio: rodizio && rodizioOpcao ? { opcao: rodizioOpcao, gestor: rodizioOpcao === 'AUTORIZADO_GESTOR' ? rodizioGestor.trim() : null } : null,
    });
    router.replace({ pathname: '/(tabs)/frota/[id]', params: { id: rascunho.localId, etapa: 'SAIDA' } });
  }

  return (
    <View style={styles.screen}>
      <Cabecalho titulo="Novo checklist" subtitulo="Saída de veículo" />
      <FaixaOffline naFila={naFila} />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.rotuloSecao}>VEÍCULO</Text>
        <View style={styles.lista}>
          {veiculos.length === 0 ? (
            <Text style={styles.vazio}>Nenhum veículo em cache. Abra a Frota com internet pelo menos uma vez.</Text>
          ) : (
            veiculos.map(v => (
              <Pressable key={v.id} style={styles.linha} onPress={() => selecionarVeiculo(v)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.linhaTitulo}>{v.apelido}</Text>
                  <Text style={styles.linhaNota}>{v.placa} · {v.tipo}{avaliarRodizio(v.placa, v.tipo, regrasRodizio).aplica ? ' · RODÍZIO HOJE' : ''}</Text>
                </View>
                <View style={[styles.marca, veiculoId === v.id && styles.marcaAtiva]} />
              </Pressable>
            ))
          )}
        </View>

        {rodizio && (
          <View style={styles.rodizioCaixa}>
            <Text style={styles.rodizioTitulo}>🚦 Rodízio hoje — placa final {rodizio.final}</Text>
            <Text style={styles.rodizioTexto}>
              {rodizio.motivo}
              {rodizio.horarioProibidoAgora ? ' Agora já é horário do rodízio.' : ''}
              {rodizio.caminhao ? ' Caminhão: confira também as restrições de caminhões (ZMRC).' : ''}
            </Text>
            {OPCOES_RODIZIO.map(o => (
              <Pressable key={o.opcao} style={[styles.rodizioOpcao, rodizioOpcao === o.opcao && styles.rodizioOpcaoAtiva]} onPress={() => setRodizioOpcao(o.opcao)}>
                <View style={[styles.marca, rodizioOpcao === o.opcao && styles.marcaAtiva]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.rodizioOpcaoTitulo}>{o.titulo}</Text>
                  <Text style={styles.rodizioOpcaoNota}>{o.nota}</Text>
                </View>
              </Pressable>
            ))}
            {rodizioOpcao === 'AUTORIZADO_GESTOR' && (
              <TextInput
                style={styles.input}
                value={rodizioGestor}
                onChangeText={setRodizioGestor}
                placeholder="Nome do gestor que autorizou"
                placeholderTextColor={colors.textSubtle}
              />
            )}
          </View>
        )}

        <View style={styles.camposLado}>
          <View style={styles.campo}>
            <Text style={styles.rotulo}>KM inicial</Text>
            <TextInput
              style={styles.input}
              keyboardType="number-pad"
              value={kmInicial}
              onChangeText={setKmInicial}
              placeholder="0"
              placeholderTextColor={colors.textSubtle}
            />
          </View>
          <View style={styles.campo}>
            <Text style={styles.rotulo}>Motorista</Text>
            <View style={[styles.input, styles.inputDesabilitado]}>
              <Text style={styles.inputDesabilitadoTexto} numberOfLines={1}>
                {perfil?.tipo === 'PORTAL' ? (perfil.funcionarioNome ?? perfil.nome) : perfil?.nome}
              </Text>
            </View>
          </View>
        </View>

        <Text style={styles.rotuloSecao}>COMBUSTÍVEL</Text>
        <View style={styles.chips}>
          {COMBUSTIVEL_CHIPS.map(c => (
            <Pressable key={c} style={[styles.chip, combustivel === c && styles.chipAtivo]} onPress={() => setCombustivel(c)}>
              <Text style={[styles.chipTexto, combustivel === c && styles.chipTextoAtivo]}>{c}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.campo}>
          <Text style={styles.rotulo}>Destino</Text>
          <TextInput
            style={styles.input}
            value={destino}
            onChangeText={setDestino}
            placeholder="Ex.: Anhembi · Pavilhão 4"
            placeholderTextColor={colors.textSubtle}
          />
        </View>

        <Text style={styles.notaNumeracao}>
          Com rede, o número definitivo (CKL-VEI-######) vem do sistema ao salvar. Sem rede, o checklist
          fica com um número provisório até sincronizar.
        </Text>

        <Pressable
          style={[styles.botao, !podeCriar && styles.botaoDesabilitado]}
          onPress={criar}
          disabled={!podeCriar}
        >
          <Text style={styles.botaoTexto}>CRIAR E COMEÇAR A VISTORIA</Text>
        </Pressable>
        {rodizioPendente && (
          <Text style={styles.rodizioAviso}>Veículo no rodízio hoje: escolha uma opção no quadro 🚦{rodizioOpcao === 'AUTORIZADO_GESTOR' ? ' e informe o gestor' : ''}.</Text>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  container: { padding: 17, gap: 14 },
  rotuloSecao: { fontSize: 10, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 1 },
  vazio: { fontSize: 12.5, color: colors.textMuted, padding: 12 },
  lista: { borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder, overflow: 'hidden' },
  linha: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: colors.surfaceBorder },
  linhaTitulo: { fontSize: 14, fontWeight: '700', color: colors.white },
  linhaNota: { fontSize: 11, color: colors.textMuted },
  marca: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.surfaceBorder },
  marcaAtiva: { borderColor: colors.accent, backgroundColor: colors.accent },
  camposLado: { flexDirection: 'row', gap: 12 },
  campo: { flex: 1, gap: 6 },
  rotulo: { fontSize: 10, fontWeight: '900', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 1 },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.surfaceBorder,
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    color: colors.white,
    justifyContent: 'center',
  },
  inputDesabilitado: { opacity: 0.7 },
  inputDesabilitadoTexto: { fontSize: 14, color: colors.textSecondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: colors.surfaceBorder },
  chipAtivo: { borderColor: colors.accent, backgroundColor: 'rgba(51,102,153,0.25)' },
  chipTexto: { fontSize: 12, fontWeight: '700', color: colors.textMuted },
  chipTextoAtivo: { color: colors.white },
  notaNumeracao: { fontSize: 11, color: colors.textSubtle, lineHeight: 16 },
  botao: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  botaoDesabilitado: { opacity: 0.5 },
  botaoTexto: { color: colors.white, fontWeight: '900', fontSize: 13, letterSpacing: 0.5 },
  rodizioCaixa: { borderRadius: 14, borderWidth: 1.5, borderColor: '#d4a017', backgroundColor: 'rgba(212,160,23,0.12)', padding: 14, gap: 10 },
  rodizioTitulo: { fontSize: 14, fontWeight: '800', color: colors.white },
  rodizioTexto: { fontSize: 12.5, color: colors.textSecondary, lineHeight: 18 },
  rodizioOpcao: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.surfaceBorder, backgroundColor: colors.surface, padding: 12 },
  rodizioOpcaoAtiva: { borderColor: colors.accent },
  rodizioOpcaoTitulo: { fontSize: 13, fontWeight: '700', color: colors.white },
  rodizioOpcaoNota: { fontSize: 11.5, color: colors.textMuted, marginTop: 2 },
  rodizioAviso: { fontSize: 11.5, color: '#d4a017', textAlign: 'center' },
});
