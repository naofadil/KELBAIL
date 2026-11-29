import { useMemo, useState } from 'react'
import { Minus, Plus, LoaderCircle, CircleAlert, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { eventCountry, operatorsFor } from '@/lib/geo'
import { eventStatus } from '@/lib/utils'
import { MAX_TICKETS_PER_PERSON } from '@/api/client'
import { getCheckoutMode } from '@/lib/checkoutPolicy'

export default function PurchaseDialog({ open, onOpenChange, event, onConfirm, defaultName = '' }) {
  const [quantity, setQuantity] = useState(1)
  const [buyerName, setBuyerName] = useState(defaultName)
  const [step, setStep] = useState('details')
  const [sending, setSending] = useState(false)
  const checkoutMode = getCheckoutMode(import.meta.env)

  const country = eventCountry(event)
  const operators = useMemo(() => operatorsFor(country), [country])
  const [operator, setOperator] = useState(operators[0])

  const { remaining } = eventStatus(event)
  const maxQty = Math.max(1, Math.min(MAX_TICKETS_PER_PERSON, remaining))
  const total = (event?.ticket_price || 0) * quantity
  const simulateRequest = async () => {
    if (checkoutMode !== 'demo') {
      toast.error('Billetterie indisponible : un serveur de paiement sécurisé doit être configuré.')
      return
    }
    try {
      setSending(true)
      await onConfirm({
        quantity, buyerName: buyerName.trim(), totalPrice: total,
        operator: 'Démonstration', ussdCode: null, paymentMethod: 'demo',
      })
      setStep('submitted')
    } catch (e) {
      toast.error(e.message || "Impossible d'enregistrer la demande de démonstration")
    } finally { setSending(false) }
  }

  const close = () => {
    setStep('details'); setQuantity(1); setBuyerName(defaultName); setSending(false);
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent className="bg-card border-border max-w-sm mx-auto">
        {step === 'details' && (
          <>
            <DialogHeader>
              <DialogTitle className="text-foreground">Acheter des billets</DialogTitle>
              <DialogDescription className="text-muted-foreground">{event?.title}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 mt-2">
              <div>
                <Label className="text-foreground text-sm">Nom du participant</Label>
                <Input
                  value={buyerName} onChange={(e) => setBuyerName(e.target.value)}
                  placeholder="Ex: Amadou Diallo" className="mt-1.5 bg-secondary border-border text-foreground"
                />
                <p className="text-xs text-muted-foreground mt-1">Ce nom sera vérifié à l'entrée. Le billet sera enregistré à ce nom sur votre compte.</p>
              </div>

              <div>
                <Label className="text-foreground text-sm">Nombre de billets</Label>
                <div className="flex items-center gap-4 mt-1.5">
                  <button
                    onClick={() => setQuantity(Math.max(1, quantity - 1))} disabled={quantity <= 1}
                    className="w-10 h-10 rounded-xl bg-secondary border border-border flex items-center justify-center text-foreground hover:bg-primary/10 transition-colors disabled:opacity-40"
                    aria-label="Retirer un billet"
                  ><Minus className="w-4 h-4" /></button>
                  <span className="text-2xl font-bold text-foreground w-8 text-center">{quantity}</span>
                  <button
                    onClick={() => setQuantity(Math.min(maxQty, quantity + 1))} disabled={quantity >= maxQty}
                    className="w-10 h-10 rounded-xl bg-secondary border border-border flex items-center justify-center text-foreground hover:bg-primary/10 transition-colors disabled:opacity-40"
                    aria-label="Ajouter un billet"
                  ><Plus className="w-4 h-4" /></button>
                  <span className="text-xs text-muted-foreground">
                    {remaining <= 10 ? `${remaining} place(s) restantes` : `max. ${MAX_TICKETS_PER_PERSON} par personne`}
                  </span>
                </div>
              </div>

              <div className="bg-secondary/50 rounded-xl p-4 border border-border/50">
                <div className="flex justify-between text-sm text-muted-foreground mb-1">
                  <span>{quantity} × billet</span>
                  <span>{event?.ticket_price?.toLocaleString('fr-FR')} F</span>
                </div>
                <div className="flex justify-between font-bold text-foreground text-lg border-t border-border/50 pt-2 mt-2">
                  <span>Total</span>
                  <span className="text-primary">{total.toLocaleString('fr-FR')} F CFA</span>
                </div>
                <p className="text-xs text-muted-foreground mt-2">Aucun frais de service ajouté.</p>
              </div>

              <Button
                className="w-full bg-primary text-primary-foreground hover:bg-primary/90 h-12 text-base font-semibold rounded-xl"
                onClick={() => setStep('payment')} disabled={!buyerName.trim() || checkoutMode !== 'demo'}
              >
                {checkoutMode === 'demo' ? 'Simuler une réservation' : 'Billetterie temporairement indisponible'}
              </Button>
            </div>
          </>
        )}

        {step === 'payment' && (
          <>
            <DialogHeader>
              <DialogTitle className="text-foreground">Simulation de réservation</DialogTitle>
              <DialogDescription className="text-muted-foreground">
                {total.toLocaleString('fr-FR')} F CFA · {event?.title}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 mt-2">
              <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-foreground">
                <div className="flex items-start gap-2 font-semibold"><CircleAlert className="w-5 h-5 shrink-0" />
                  Mode démonstration — aucun paiement n'est demandé.
                </div>
                <p className="mt-2 text-muted-foreground">
                  Ne transfère pas d'argent. Aucun numéro marchand, code USSD ou portefeuille bancaire n'est utilisé.
                  Le billet créé restera en attente et ne permettra pas d'accéder à un événement réel.
                </p>
              </div>
              <p className="text-sm text-muted-foreground">
                {quantity} billet{quantity > 1 ? 's' : ''} de test · {operator?.name || 'Simulation'}.
              </p>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1 border-border text-foreground h-11 rounded-xl" onClick={() => setStep('details')}>
                  Retour
                </Button>
                <Button className="flex-1 bg-primary text-primary-foreground h-11 rounded-xl font-semibold"
                  onClick={simulateRequest} disabled={sending}>
                  {sending ? <><LoaderCircle className="w-4 h-4 animate-spin mr-2" />Enregistrement...</> : 'Créer un billet test'}
                </Button>
              </div>
            </div>
          </>
        )}

        {step === 'submitted' && (
          <div className="text-center py-4">
            <div className="w-16 h-16 rounded-full bg-primary/15 flex items-center justify-center mx-auto mb-4">
              <CircleAlert className="w-8 h-8 text-primary" />
            </div>
            <h3 className="text-xl font-bold text-foreground mb-2">Demande de test enregistrée</h3>
            <p className="text-sm text-muted-foreground mb-1">
              {quantity} billet{quantity > 1 ? 's' : ''} pour « {event?.title} »
            </p>
            <div className="bg-primary/10 border border-primary/20 rounded-lg p-3 mt-4 mb-4 text-left">
              <p className="text-xs text-primary flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 flex-shrink-0 mt-0.5" />
                Ce billet est en attente : il n'a pas été payé ni validé par un serveur. Il ne donne aucun droit d'entrée.
              </p>
            </div>
            <Button
              className="w-full bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-xl font-semibold"
              onClick={() => { close(); window.location.hash = '#/billets' }}
            >
              Voir mes billets
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
