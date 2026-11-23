package expo.modules.ourroadvision

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class ModelEnvelopeTest {
  private val payload = ByteArray(91) { (it * 7).toByte() }
  private val key = ByteArray(32) { (it + 11).toByte() }
  private val magic = "ORRMOD01".toByteArray(Charsets.US_ASCII)
  private fun hash(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
    .joinToString("") { "%02x".format(it.toInt() and 255) }

  private fun envelope(): ByteArray {
    val nonce = ByteArray(12) { (it + 31).toByte() }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
    cipher.updateAAD(magic)
    val sealed = cipher.doFinal(payload)
    return magic + nonce + sealed.copyOfRange(payload.size, sealed.size) + sealed.copyOfRange(0, payload.size)
  }

  @Test fun authenticEnvelopeRoundTripsWithoutChangingCallerKey() {
    val originalKey = key.copyOf()
    assertArrayEquals(payload, ModelEnvelope.decrypt(envelope(), key, payload.size, hash(payload)))
    assertArrayEquals(originalKey, key)
  }

  @Test fun alteredMagicTagAndCiphertextAreRejected() {
    for (index in listOf(0, 20, 36, 70)) {
      val modified = envelope().also { it[index] = (it[index].toInt() xor 1).toByte() }
      assertThrows(Exception::class.java) { ModelEnvelope.decrypt(modified, key, payload.size, hash(payload)) }
    }
  }

  @Test fun wrongKeyHashAndDeclaredLengthAreRejected() {
    assertThrows(Exception::class.java) {
      ModelEnvelope.decrypt(envelope(), key.copyOf().also { it[0] = 0 }, payload.size, hash(payload))
    }
    assertThrows(Exception::class.java) { ModelEnvelope.decrypt(envelope(), key, payload.size, "0".repeat(64)) }
    assertThrows(Exception::class.java) { ModelEnvelope.decrypt(envelope(), key, payload.size + 1, hash(payload)) }
    assertThrows(Exception::class.java) { ModelEnvelope.decrypt(byteArrayOf(), key, 0, hash(payload)) }
  }
}
