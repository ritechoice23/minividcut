import test from 'node:test'
import assert from 'node:assert/strict'
import {badgeDraft,badgeReply} from '../src/edit-sticker.ts'
import {newEdit,serializeEdit,parseEdit} from '../src/edit-doc.ts'
test('only a local, bounded badge description is rendered and stored',()=>{
 const op={op:'text',text:'Weekend walk',reason:'#112233'}
 const json=(change={},symbol='🌿')=>JSON.stringify({reply:symbol,ops:[{...op,...change}]})
 const badge=badgeReply(json())
 const doc=badgeDraft(newEdit({id:'b',name:'Demo',now:0}),badge,1)
 assert.deepEqual(parseEdit(serializeEdit(doc)),doc)
 assert.equal(doc.items[0].props.badgeOrigin,'assistant')
 for(const raw of [json({reason:'url(file)'}),json({op:'cut'}),json({text:'<script>'}),json({},'http://host'),json({text:'a'.repeat(26)})])assert.throws(()=>badgeReply(raw))
})
