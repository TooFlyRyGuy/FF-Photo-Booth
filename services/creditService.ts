import { supabase, supabasePublic } from '../lib/supabase';
import { decideCreditCheck, CREDIT_CHECK_TIMEOUT_MS, type CreditCheckStatus, type CreditRpcOutcome } from '../lib/creditCheck';
import { unlimitedUsageLogSucceeded } from '../lib/abandonedRegenerateSave';
import {
  fetchTotalCreditsResult,
  sendLowCreditWarningIfNeeded,
  defaultCreditWarningStorage,
  type TotalCreditsResult,
  type CreditWarningLevel,
  type CreditWarningPayload,
} from '../lib/creditWarnings';

export interface CreditBalance {
  subscription_credits: number;
  purchased_credits: number;
  event_credits: number;
  image_credits: number;
  total: number;
  subscription_sms_credits: number;
  purchased_sms_credits: number;
  event_sms_credits: number;
  total_sms_credits: number;
}

export interface CreditLedgerEntry {
  id: string;
  user_id: string;
  source: 'subscription' | 'credit_pack' | 'event' | 'admin_grant' | 'consumption';
  amount: number;
  balance_after: number;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  metadata: Record<string, any>;
  created_at: string;
}

export interface CreditTopupProduct {
  id: string;
  name: string;
  credits: number;
  price_cents: number;
  stripe_price_id: string | null;
  stripe_product_id: string | null;
  is_active: boolean;
  display_order: number;
}

export const getCreditBalance = async (userId: string): Promise<CreditBalance> => {
  console.log('📊 getCreditBalance called for userId:', userId);
  console.log('📊 userId type:', typeof userId, 'length:', userId?.length);

  if (!userId) {
    console.error('❌ userId is null or undefined');
    return {
      subscription_credits: 0,
      purchased_credits: 0,
      event_credits: 0,
      image_credits: 0,
      total: 0,
      subscription_sms_credits: 0,
      purchased_sms_credits: 0,
      event_sms_credits: 0,
      total_sms_credits: 0,
    };
  }

  // Use SECURITY DEFINER function to bypass RLS (required for anonymous kiosk users)
  const { data, error } = await supabase
    .rpc('get_user_credit_balance', { p_user_id: userId })
    .maybeSingle();

  console.log('📊 Database response:', { data, error });

  if (error) {
    console.error('Failed to fetch credit balance:', error);
    return {
      subscription_credits: 0,
      purchased_credits: 0,
      event_credits: 0,
      image_credits: 0,
      total: 0,
      subscription_sms_credits: 0,
      purchased_sms_credits: 0,
      event_sms_credits: 0,
      total_sms_credits: 0,
    };
  }

  if (!data) {
    console.log('⚠️ No data returned from database');
    return {
      subscription_credits: 0,
      purchased_credits: 0,
      event_credits: 0,
      image_credits: 0,
      total: 0,
      subscription_sms_credits: 0,
      purchased_sms_credits: 0,
      event_sms_credits: 0,
      total_sms_credits: 0,
    };
  }

  console.log('📊 Credit balance from function:', data);

  return {
    subscription_credits: data.subscription_credits || 0,
    purchased_credits: data.purchased_credits || 0,
    event_credits: data.event_credits || 0,
    image_credits: data.image_credits || 0,
    total: data.total_credits || 0,
    subscription_sms_credits: data.subscription_sms_credits || 0,
    purchased_sms_credits: data.purchased_sms_credits || 0,
    event_sms_credits: data.event_sms_credits || 0,
    total_sms_credits: data.total_sms_credits || 0,
  };
};

export const consumeCredit = async (userId: string, amount: number = 1, imageId?: string | null): Promise<{
  success: boolean;
  consumed_from?: string;
  balance_after?: number;
  error?: string;
  available?: number;
}> => {
  const { data, error } = await supabase.rpc('consume_credit', {
    p_user_id: userId,
    p_amount: amount,
    ...(imageId ? { p_image_id: imageId } : {}),
  });

  if (error) {
    console.error('Failed to consume credit:', error);
    return {
      success: false,
      error: 'Failed to consume credit',
    };
  }

  return data;
};

// Adding credits is server-only (Stripe webhook, service role); see migration 20261120150000_credit_security_fix.

export const getCreditLedger = async (
  userId: string,
  limit: number = 50
): Promise<CreditLedgerEntry[]> => {
  const { data, error } = await supabase
    .from('credit_ledger')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.error('Failed to fetch credit ledger:', error);
    return [];
  }

  return data || [];
};

export const getCreditTopupProducts = async (): Promise<CreditTopupProduct[]> => {
  const { data, error } = await supabase
    .from('credit_topup_products')
    .select('*')
    .eq('is_active', true)
    .order('display_order');

  if (error) {
    console.error('Failed to fetch credit topup products:', error);
    return [];
  }

  return data || [];
};

/**
 * Checks whether the owner has credits. `status` tells "no credits" (the RPC answered) apart from
 * "could not check" (network/RPC error or timeout), so a kiosk that loses Wi-Fi does not show OUT OF CREDITS.
 * `available` stays for older callers and is true only when status is 'ok'.
 */
export const checkCreditAvailability = async (
  userId: string,
  type: 'image' | 'event' = 'image',
  creditCost: number = 1,
  options: { publicClient?: boolean } = {},
): Promise<{
  available: boolean;
  status: CreditCheckStatus;
  remaining: number;
  reason?: string;
}> => {
  console.log('🔍 checkCreditAvailability called:', { userId, type });

  let outcome: CreditRpcOutcome;
  if (!userId) {
    outcome = { error: new Error('Missing userId') };
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CREDIT_CHECK_TIMEOUT_MS);
    try {
      const client = options.publicClient ? supabasePublic : supabase;
      const { data, error } = await client
        .rpc('get_user_credit_balance', { p_user_id: userId })
        .abortSignal(controller.signal)
        .maybeSingle();
      outcome = { data: data as CreditRpcOutcome['data'], error: error ?? undefined };
    } catch (thrown) {
      outcome = { thrown };
    } finally {
      clearTimeout(timer);
    }
  }

  const decision = decideCreditCheck(outcome, type, creditCost);
  console.log('💰 Credit check:', { type, ...decision, error: outcome.error ?? outcome.thrown });

  if (decision.status === 'error') {
    return {
      available: false,
      status: 'error',
      remaining: 0,
      reason: 'Could not check credits (connection issue). Please try again.',
    };
  }
  if (decision.status === 'no-credits') {
    return {
      available: false,
      status: 'no-credits',
      remaining: decision.remaining,
      reason: type === 'image'
        ? 'No image credits available. Please purchase credits or upgrade your plan.'
        : 'No event credits available. Please purchase an event pass.',
    };
  }
  return { available: true, status: 'ok', remaining: decision.remaining };
};

/**
 * Look up the owner's total remaining credits, distinguishing a real total
 * from a failed, timed-out, or empty response. Warning emails must use this
 * (never treat a failed lookup as 0).
 */
export const getTotalCreditsResult = async (userId: string): Promise<TotalCreditsResult> => {
  return fetchTotalCreditsResult(userId, async (id, signal) => {
    const { data, error } = await supabase
      .rpc('get_total_credits', { p_user_id: id })
      .abortSignal(signal);
    return { data, error: error ?? undefined };
  });
};

/**
 * Same contract as before: returns 0 when the lookup fails. Do not use this
 * to decide whether to email a low-credit warning (0 on error caused false
 * CRITICAL emails). Prefer getTotalCreditsResult for any new caller.
 */
export const getTotalCredits = async (userId: string): Promise<number> => {
  const result = await getTotalCreditsResult(userId);
  return result.ok ? result.total : 0;
};

const postLowCreditWarning = async (payload: CreditWarningPayload): Promise<void> => {
  const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/low-credit-warning`;
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`low-credit-warning HTTP ${response.status}`);
  }
};

/**
 * After a photo is saved, maybe email the owner. Looks up credits with a
 * timeout, sends only the single most severe level, and never throws.
 * Events with unlimited_credits should pass skip: true.
 */
export const maybeSendLowCreditWarning = async (options: {
  userId: string;
  eventName: string;
  skip?: boolean;
}): Promise<CreditWarningLevel | null> => {
  return sendLowCreditWarningIfNeeded(options, {
    getTotalCreditsResult,
    sendWarning: postLowCreditWarning,
    storage: defaultCreditWarningStorage,
  });
};

export interface EventCreditStatus {
  creditLimit: number | null;
  creditsUsed: number;
  remaining: number | null;
}

export const getEventCreditStatus = async (
  eventId: string,
  options: { publicClient?: boolean } = {},
): Promise<EventCreditStatus> => {
  const client = options.publicClient ? supabasePublic : supabase;
  const { data, error } = await client
    .rpc('get_event_credit_status', { p_event_id: eventId })
    .maybeSingle();

  if (error) {
    console.error('Failed to fetch event credit status:', error);
    return { creditLimit: null, creditsUsed: 0, remaining: null };
  }

  if (!data) {
    return { creditLimit: null, creditsUsed: 0, remaining: null };
  }

  return {
    creditLimit: data.credit_limit,
    creditsUsed: data.credits_used || 0,
    remaining: data.remaining,
  };
};

export const reserveEventCredits = async (eventId: string, amount: number): Promise<string | null> => {
  const { data, error } = await supabase.rpc('reserve_event_credits', {
    p_event_id: eventId,
    p_amount: amount,
  });

  if (error) {
    console.error('Failed to reserve event credits:', error);
    return null;
  }

  return data;
};

// success = true keeps the credits on the event; false refunds them (failed generation).
export const finishEventCreditReservation = async (reservationId: string, success: boolean = true): Promise<boolean> => {
  const { data, error } = await supabase.rpc('finish_event_credit_reservation', {
    p_reservation_id: reservationId,
    p_success: success,
  });

  if (error) {
    console.error('Failed to finish event credit reservation:', error);
    return false;
  }

  return data === true;
};

/** Usage log for events marked unlimited_credits. Returns false when the log did not land. */
export const logBypassedEventCreditUsage = async (eventId: string, amount: number, imageId?: string | null): Promise<boolean> => {
  try {
    const { data, error } = await supabase.rpc('log_bypassed_event_credit_usage', {
      p_event_id: eventId,
      p_amount: amount,
      ...(imageId ? { p_image_id: imageId } : {}),
    });
    if (error) {
      console.warn('Bypassed credit usage was not logged (RPC may not exist yet):', error.message);
      return false;
    }
    // The function returns a usage id on success and null when it refused to log.
    return unlimitedUsageLogSucceeded(data);
  } catch (err) {
    console.warn('Bypassed credit usage was not logged:', err);
    return false;
  }
};


export { eventLimitBlocks } from '../lib/eventCredits';
