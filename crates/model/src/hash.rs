use alloc::string::String;
use alloc::vec::Vec;
use core::fmt::Write;

const BLOCK_BYTES: usize = 64;
const LENGTH_BYTES: usize = 8;
const END_OF_MESSAGE: u8 = 0x80;
const SCHEDULE_WORDS: usize = 64;
const BLOCK_WORDS: usize = 16;

const INITIAL_STATE: [u32; 8] = [
    0x6a09_e667,
    0xbb67_ae85,
    0x3c6e_f372,
    0xa54f_f53a,
    0x510e_527f,
    0x9b05_688c,
    0x1f83_d9ab,
    0x5be0_cd19,
];

const ROUND_CONSTANTS: [u32; SCHEDULE_WORDS] = [
    0x428a_2f98,
    0x7137_4491,
    0xb5c0_fbcf,
    0xe9b5_dba5,
    0x3956_c25b,
    0x59f1_11f1,
    0x923f_82a4,
    0xab1c_5ed5,
    0xd807_aa98,
    0x1283_5b01,
    0x2431_85be,
    0x550c_7dc3,
    0x72be_5d74,
    0x80de_b1fe,
    0x9bdc_06a7,
    0xc19b_f174,
    0xe49b_69c1,
    0xefbe_4786,
    0x0fc1_9dc6,
    0x240c_a1cc,
    0x2de9_2c6f,
    0x4a74_84aa,
    0x5cb0_a9dc,
    0x76f9_88da,
    0x983e_5152,
    0xa831_c66d,
    0xb003_27c8,
    0xbf59_7fc7,
    0xc6e0_0bf3,
    0xd5a7_9147,
    0x06ca_6351,
    0x1429_2967,
    0x27b7_0a85,
    0x2e1b_2138,
    0x4d2c_6dfc,
    0x5338_0d13,
    0x650a_7354,
    0x766a_0abb,
    0x81c2_c92e,
    0x9272_2c85,
    0xa2bf_e8a1,
    0xa81a_664b,
    0xc24b_8b70,
    0xc76c_51a3,
    0xd192_e819,
    0xd699_0624,
    0xf40e_3585,
    0x106a_a070,
    0x19a4_c116,
    0x1e37_6c08,
    0x2748_774c,
    0x34b0_bcb5,
    0x391c_0cb3,
    0x4ed8_aa4a,
    0x5b9c_ca4f,
    0x682e_6ff3,
    0x748f_82ee,
    0x78a5_636f,
    0x84c8_7814,
    0x8cc7_0208,
    0x90be_fffa,
    0xa450_6ceb,
    0xbef9_a3f7,
    0xc671_78f2,
];

#[must_use]
pub fn sha256_hex(bytes: &[u8]) -> String {
    let bits = u64::try_from(bytes.len())
        .unwrap_or(u64::MAX)
        .wrapping_mul(8);
    let mut message: Vec<u8> = bytes.to_vec();
    message.push(END_OF_MESSAGE);
    while message.len() % BLOCK_BYTES != BLOCK_BYTES - LENGTH_BYTES {
        message.push(0);
    }
    message.extend_from_slice(&bits.to_be_bytes());
    let mut state = INITIAL_STATE;
    for block in message.chunks_exact(BLOCK_BYTES) {
        compress(&mut state, block);
    }
    let mut hex = String::with_capacity(BLOCK_BYTES);
    for word in state {
        let _ = write!(hex, "{word:08x}");
    }
    hex
}

fn compress(state: &mut [u32; 8], block: &[u8]) {
    let mut schedule = [0_u32; SCHEDULE_WORDS];
    for (word, bytes) in schedule.iter_mut().zip(block.chunks_exact(4)) {
        *word = <[u8; 4]>::try_from(bytes).map_or(0, u32::from_be_bytes);
    }
    for index in BLOCK_WORDS..SCHEDULE_WORDS {
        let early = schedule[index - 15];
        let late = schedule[index - 2];
        let small_early = early.rotate_right(7) ^ early.rotate_right(18) ^ (early >> 3);
        let small_late = late.rotate_right(17) ^ late.rotate_right(19) ^ (late >> 10);
        schedule[index] = schedule[index - 16]
            .wrapping_add(small_early)
            .wrapping_add(schedule[index - 7])
            .wrapping_add(small_late);
    }
    let mut working = *state;
    for (constant, word) in ROUND_CONSTANTS.iter().zip(schedule) {
        let [first, second, third, fourth, fifth, sixth, seventh, eighth] = working;
        let big_fifth = fifth.rotate_right(6) ^ fifth.rotate_right(11) ^ fifth.rotate_right(25);
        let choice = (fifth & sixth) ^ (!fifth & seventh);
        let mixed = eighth
            .wrapping_add(big_fifth)
            .wrapping_add(choice)
            .wrapping_add(*constant)
            .wrapping_add(word);
        let big_first = first.rotate_right(2) ^ first.rotate_right(13) ^ first.rotate_right(22);
        let majority = (first & second) ^ (first & third) ^ (second & third);
        working = [
            mixed.wrapping_add(big_first.wrapping_add(majority)),
            first,
            second,
            third,
            fourth.wrapping_add(mixed),
            fifth,
            sixth,
            seventh,
        ];
    }
    for (slot, value) in state.iter_mut().zip(working) {
        *slot = slot.wrapping_add(value);
    }
}
