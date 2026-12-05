(() => {
  const params = new URLSearchParams(location.search);
  const advocate = {
    name: params.get('name') || 'Adv. Rina Sharma',
    field: params.get('field') || 'Family Law',
    location: params.get('location') || 'Kolkata, West Bengal',
    photo: params.get('photo') || '1.jpeg',
    fee: Math.max(0, Number(params.get('fee')) || 600)
  };
  const storageKey = 'lawlink_demo_bookings_v1';
  const slotTimes = ['10:00 AM – 10:30 AM','11:00 AM – 11:30 AM','2:00 PM – 2:30 PM','4:00 PM – 4:30 PM','6:00 PM – 6:30 PM'];
  const platformFee = 50;
  const tax = Math.round(advocate.fee * 0.18 * 100) / 100;
  const total = advocate.fee + platformFee + tax;
  const $ = id => document.getElementById(id);
  let selectedSlot = '';

  $('advocateName').textContent = advocate.name;
  $('advocateField').textContent = advocate.field;
  $('advocateLocation').textContent = advocate.location;
  $('advocatePhoto').src = '/features/advocate-matcher/' + encodeURIComponent(advocate.photo);
  $('advocatePhoto').onerror = () => { $('advocatePhoto').src = ''; $('advocatePhoto').alt = 'Advocate photo unavailable'; };
  $('advocateFee').textContent = advocate.fee.toFixed(2);
  $('taxAmount').textContent = tax.toFixed(2);
  $('totalFee').textContent = total.toFixed(2);
  $('buttonTotal').textContent = total.toFixed(2);

  function bookings() {
    try { return JSON.parse(localStorage.getItem(storageKey) || '[]'); }
    catch { return []; }
  }
  function dateKey(date) {
    return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  }
  function renderDates() {
    const select = $('bookingDate');
    select.replaceChildren();
    const available = [];
    const today = new Date(); today.setHours(0,0,0,0);
    for (let offset=1; offset<=21 && available.length<14; offset++) {
      const date = new Date(today); date.setDate(today.getDate()+offset);
      if (date.getDay() === 0) continue;
      const key = dateKey(date);
      const free = slotTimes.some(slot => !bookings().some(b => b.advocate === advocate.name && b.date === key && b.slot === slot));
      if (free) available.push(date);
    }
    if (!available.length) {
      const option = new Option('No dates currently available',''); select.add(option); select.disabled = true;
      $('slotOptions').replaceChildren(); $('availabilityNote').textContent = 'Please check again later.'; return;
    }
    select.disabled = false;
    available.forEach((date,index) => select.add(new Option(date.toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'long',year:'numeric'}),dateKey(date),index===0,index===0)));
    renderSlots();
  }
  function renderSlots() {
    const date = $('bookingDate').value;
    const container = $('slotOptions'); container.replaceChildren(); selectedSlot = '';
    const free = slotTimes.filter(slot => !bookings().some(b => b.advocate === advocate.name && b.date === date && b.slot === slot));
    if (!free.length) { $('availabilityNote').textContent = 'All times for this date were just booked. Choose another date.'; return; }
    $('availabilityNote').textContent = free.length + ' time slots available';
    free.forEach((slot,index) => {
      const button = document.createElement('button'); button.type='button'; button.className='slot-button'+(index===0?' selected':''); button.textContent=slot;
      if (index===0) selectedSlot=slot;
      button.addEventListener('click',()=>{container.querySelectorAll('.slot-button').forEach(el=>el.classList.remove('selected'));button.classList.add('selected');selectedSlot=slot;});
      container.appendChild(button);
    });
  }
  $('bookingDate').addEventListener('change',renderSlots);
  $('payButton').addEventListener('click',()=>{
    const date=$('bookingDate').value;
    if (!date || !selectedSlot) { $('bookingStatus').textContent='Choose an available appointment date and time first.'; return; }
    if (bookings().some(b=>b.advocate===advocate.name&&b.date===date&&b.slot===selectedSlot)) { $('bookingStatus').textContent='That slot was just booked. Please choose another time.'; renderDates(); return; }
    const method=document.querySelector('input[name="paymentMethod"]:checked')?.value || 'UPI (simulated)';
    const record={id:'LL-'+Date.now().toString(36).toUpperCase(),advocate:advocate.name,field:advocate.field,location:advocate.location,date,slot:selectedSlot,method,fee:advocate.fee,platformFee,tax,total,status:'Booking confirmed',createdAt:new Date().toISOString()};
    const all=bookings(); all.push(record); localStorage.setItem(storageKey,JSON.stringify(all));
    $('receiptNumber').textContent=record.id;
    $('receiptDate').textContent=new Date(record.createdAt).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'});
    $('receiptAdvocate').textContent=record.advocate+' · '+record.field;
    const d=new Date(date+'T00:00:00'); $('receiptSlot').textContent=d.toLocaleDateString('en-IN',{weekday:'long',day:'numeric',month:'long',year:'numeric'})+' · '+selectedSlot;
    $('receiptMethod').textContent=method; $('receiptFee').textContent=advocate.fee.toFixed(2); $('receiptPlatformFee').textContent=platformFee.toFixed(2); $('receiptTax').textContent=tax.toFixed(2); $('receiptTotal').textContent=total.toFixed(2);
    $('receipt').hidden=false; $('bookingStatus').textContent=''; $('downloadPayslip').disabled=false; $('receipt').scrollIntoView({behavior:'smooth',block:'start'}); renderDates();
  });
  $('downloadReceipt').addEventListener('click',()=>window.print());
  $('downloadPayslip').addEventListener('click',()=>{
    const get=id=>$(id).textContent.trim();
    const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const details=[['Receipt number',get('receiptNumber')],['Issued on',get('receiptDate')],['Advocate',get('receiptAdvocate')],['Appointment',get('receiptSlot')],['Consultation mode','Video consultation · 30 minutes'],['Payment method',get('receiptMethod')]];
    const metadata=details.map(([label,value])=>'<div class="detail"><span>'+escape(label)+'</span><strong>'+escape(value)+'</strong></div>').join('');
    const rows=[['Consultation fee',get('receiptFee')],['Platform fee',get('receiptPlatformFee')],['Estimated tax',get('receiptTax')]].map(([label,value])=>'<tr><td>'+escape(label)+'</td><td>₹'+escape(value)+'</td></tr>').join('');
    const page='<!doctype html><html lang="en-IN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>LawLink Appointment Receipt</title><style>*{box-sizing:border-box}body{font:15px Arial,sans-serif;color:#26384d;background:#f4f6f8;margin:0;padding:36px 16px}.slip{max-width:700px;margin:auto;background:#fff;border:1px solid #dfe5eb;border-radius:12px;padding:34px 40px}.brand{display:flex;align-items:center;gap:12px;padding-bottom:22px;border-bottom:2px solid #18314c}.icon{display:grid;place-items:center;width:42px;height:42px;border-radius:12px;background:#fff1e4;color:#c77929;font-size:23px}.brand strong{display:block;color:#18314c;font-size:21px}.brand small{color:#78879a;letter-spacing:2px;font-size:10px}.state{margin-left:auto;color:#267a55;font-size:11px;font-weight:bold;letter-spacing:1px}.title{padding:24px 0 13px}.title small{color:#b86e23;letter-spacing:1.5px;font-weight:bold}.title h1{font-size:23px;color:#18314c;margin:8px 0}.title p{color:#708096;margin:0}.details{display:grid;grid-template-columns:1fr 1fr;gap:0 30px;padding:12px 0 22px}.detail{padding:11px 0;border-bottom:1px solid #edf0f3}.detail span{display:block;color:#7a8797;font-size:12px;margin-bottom:4px}.detail strong{font-size:14px}.caption{color:#18314c;font-size:14px;margin:8px 0}table{border-collapse:collapse;width:100%;margin-top:8px}td{padding:12px 4px;border-bottom:1px solid #edf0f3}td:last-child{text-align:right;font-weight:600}.total td{font-size:17px;font-weight:bold;color:#18314c;border-bottom:0;padding-top:16px}.paid{display:flex;gap:10px;align-items:center;background:#f0f8f3;border:1px solid #d5ebdc;border-radius:8px;padding:13px;margin-top:13px;color:#276246;font-weight:bold}.paid small{display:block;font-weight:normal;color:#718378;margin-top:3px}.foot{border-top:1px solid #e8edf1;margin-top:23px;padding-top:15px;color:#7e8a99;font-size:11px;line-height:1.5}@media print{body{background:white;padding:0}.slip{border:0;border-radius:0;padding:18px;max-width:none}}</style><main class="slip"><header class="brand"><span class="icon">⚖</span><span><strong>LawLink</strong><small>APPOINTMENT RECEIPT</small></span><span class="state">BOOKING CONFIRMED</span></header><section class="title"><small>PAYMENT RECORD</small><h1>Consultation booking</h1><p>Your appointment has been reserved successfully.</p></section><section class="details">'+metadata+'</section><h2 class="caption">Fee breakdown</h2><table>'+rows+'<tr class="total"><td>Total</td><td>₹'+escape(get('receiptTotal'))+'</td></tr></table><div class="paid"><span>✓</span><span>Booking confirmed</span></div><footer class="foot">LawLink appointment receipt.</footer></main></html>';
    const blob=new Blob([page],{type:'text/html;charset=utf-8'}); const url=URL.createObjectURL(blob); const link=document.createElement('a'); link.href=url; link.download=get('receiptNumber')+'-appointment-receipt.html'; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  });
  $('bookAnother').addEventListener('click',()=>{$('receipt').hidden=true;renderDates();$('bookingDate').scrollIntoView({behavior:'smooth',block:'center'});});
  renderDates();
})();