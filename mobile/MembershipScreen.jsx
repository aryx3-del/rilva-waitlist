import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

const plans = [
  {
    id: 'member', title: 'Rilva Member', icon: require('./assets/badges/member.png'),
    included: 'Discover profiles, send Signals, and chat with mutual matches.',
  },
  {
    id: 'plus', title: 'Rilva Plus', icon: require('./assets/badges/plus.png'),
    price: { INR: '₹1,399', USD: '$15' }, yearly: { INR: '₹9,399', USD: '$99' },
    included: 'Advanced filters, incoming Signals, more Signals and Wingman drafts.',
  },
  {
    id: 'pro', title: 'Rilva Pro', icon: require('./assets/badges/pro.png'),
    price: { INR: '₹2,799', USD: '$29' },
    included: 'All planned Plus benefits, Wingman rewrites, and personalized date ideas.',
  },
];

export default function MembershipScreen({ tier }) {
  const [currency, setCurrency] = useState('INR');
  return <View style={styles.screen}>
    <Text style={styles.copy}>Paid plans are coming soon. Prices shown are planned launch prices.</Text>
    <View style={styles.currencies} accessibilityLabel="Display currency">
      {['INR', 'USD'].map(value => {
        const active = value === currency;
        return <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: active }}
          onPress={() => setCurrency(value)} style={[styles.currency, active && styles.currencySelected]}>
          <Text style={[styles.currencyLabel, active && styles.selectedLabel]}>{value}</Text>
        </Pressable>;
      })}
    </View>
    {plans.map(plan => <View key={plan.id} style={[styles.plan, plan.id === 'pro' && styles.pro]}>
      <View style={styles.planHeader}>
        <Image source={plan.icon} style={styles.icon} accessible={false} />
        <View style={styles.identity}>
          <Text accessibilityRole="header" style={styles.title}>{plan.title}</Text>
          {tier === plan.id && <Text style={styles.status}>Your plan</Text>}
        </View>
      </View>
      <Text style={styles.price}>{plan.price ? plan.price[currency] : 'Free'}{plan.price && <Text style={styles.unit}> / month</Text>}</Text>
      {plan.yearly && <Text style={styles.copy}>Or {plan.yearly[currency]} per year</Text>}
      <Text style={styles.copy}>{plan.price ? 'Planned benefits · ' : ''}{plan.included}</Text>
    </View>)}
    <Text style={styles.copy}>Photo verification is available across membership tiers.</Text>
  </View>;
}

const styles = StyleSheet.create({
  screen: { gap: 13 },
  copy: { color: '#6e5047', fontSize: 14, lineHeight: 21 },
  currencies: { flexDirection: 'row', gap: 8 },
  currency: { paddingHorizontal: 15, justifyContent: 'center', minHeight: 44, borderRadius: 15, borderColor: '#e5d3c7', borderWidth: 1 },
  currencySelected: { backgroundColor: '#673d3d', borderColor: '#673d3d' },
  currencyLabel: { color: '#673d3d', fontWeight: '700' },
  selectedLabel: { color: '#fffaf5' },
  plan: { backgroundColor: '#fffaf5', borderRadius: 19, borderWidth: 1, borderColor: '#e5d3c7', padding: 16, gap: 7 },
  pro: { backgroundColor: '#f6e9e1' },
  planHeader: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  icon: { width: 44, height: 44 },
  identity: { flex: 1 },
  title: { color: '#38241f', fontSize: 24, fontFamily: 'serif' },
  status: { color: '#75453e', fontSize: 13, lineHeight: 20, fontWeight: '700' },
  price: { color: '#38241f', fontSize: 25, fontWeight: '700' },
  unit: { color: '#6e5047', fontSize: 14, fontWeight: '500' },
});
